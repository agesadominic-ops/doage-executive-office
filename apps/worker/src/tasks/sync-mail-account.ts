import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import { z } from "zod";

export const SyncPayload = z.object({ account_id: z.string().uuid() });

export type MailCredentials = {
  id: string;
  email_address: string;
  username: string;
  password: string;
  imap_host: string;
  imap_port: number;
  imap_tls: boolean;
  sync_days: number;
  uid_validity: string | number | null;
  last_uid: string | number;
  status: string;
};

export type StoredMessage = {
  uid: number;
  message_id: string | null;
  in_reply_to: string | null;
  from_address: string | null;
  from_name: string | null;
  to: string[];
  cc: string[];
  subject: string | null;
  sent_at: string | null;
  snippet: string | null;
  body_text: string | null;
  has_attachments: boolean;
  is_read: boolean;
  is_answered: boolean;
};

export type MailStore = {
  credentials: (accountId: string) => Promise<MailCredentials | null>;
  record: (accountId: string, uidValidity: number, lastUid: number, messages: StoredMessage[]) => Promise<number>;
  recordError: (accountId: string, error: string, authFailed: boolean) => Promise<void>;
};

/** What the sync needs from an IMAP connection; ImapFlow provides it, tests fake it. */
export type MailboxReader = {
  open: () => Promise<{ uidValidity: number }>;
  searchUids: (query: { sinceUid?: number; sinceDate?: Date }) => Promise<number[]>;
  fetchRaw: (uids: number[]) => AsyncIterable<{ uid: number; seen: boolean; answered?: boolean; source: Buffer | undefined }>;
  close: () => Promise<void>;
};

const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_INITIAL_MESSAGES = 500;
const BATCH = 25;

function addresses(value: AddressObject | AddressObject[] | undefined): string[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.flatMap((a) => a.value.map((v) => v.address?.toLowerCase()).filter((x): x is string => Boolean(x)));
}

function clean(text: string | undefined | null) {
  if (!text) return null;
  return text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() || null;
}

/** Turns a raw RFC 822 message into the row we store. */
export async function toStoredMessage(uid: number, seen: boolean, source: Buffer, answered = false): Promise<StoredMessage> {
  const parsed = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true });
  const from = parsed.from?.value[0];
  const body = clean(parsed.text) ?? clean(typeof parsed.html === "string" ? parsed.html.replace(/<[^>]+>/g, " ") : null);
  return {
    uid,
    message_id: parsed.messageId ?? null,
    in_reply_to: typeof parsed.inReplyTo === "string" ? parsed.inReplyTo : null,
    from_address: from?.address?.toLowerCase() ?? null,
    from_name: from?.name || null,
    to: addresses(parsed.to),
    cc: addresses(parsed.cc),
    subject: parsed.subject ?? null,
    sent_at: parsed.date && !Number.isNaN(parsed.date.getTime()) ? parsed.date.toISOString() : null,
    snippet: body ? body.replace(/\s+/g, " ").slice(0, 280) : null,
    body_text: body ? body.slice(0, 50_000) : null,
    has_attachments: parsed.attachments.some((a) => a.contentDisposition === "attachment"),
    is_read: seen,
    is_answered: answered,
  };
}

export function imapReader(c: MailCredentials): MailboxReader {
  const client = new ImapFlow({
    host: c.imap_host,
    port: c.imap_port,
    secure: c.imap_tls,
    auth: { user: c.username, pass: c.password },
    logger: false,
    socketTimeout: 60_000,
  });
  let release: (() => void) | undefined;
  return {
    async open() {
      await client.connect();
      const lock = await client.getMailboxLock("INBOX", { readOnly: true });
      release = () => lock.release();
      const box = client.mailbox;
      return { uidValidity: box ? Number(box.uidValidity) : 0 };
    },
    async searchUids({ sinceUid, sinceDate }) {
      const query = sinceUid !== undefined ? { uid: `${sinceUid + 1}:*` } : { since: sinceDate };
      const result = await client.search(query, { uid: true });
      return Array.isArray(result) ? result : [];
    },
    async *fetchRaw(uids) {
      for await (const m of client.fetch(uids, { uid: true, flags: true, source: { maxLength: MAX_SOURCE_BYTES } }, { uid: true })) {
        yield { uid: m.uid, seen: m.flags?.has("\\Seen") ?? false, answered: m.flags?.has("\\Answered") ?? false, source: m.source };
      }
    },
    async close() {
      release?.();
      await client.logout().catch(() => client.close());
    },
  };
}

export function makeSyncMailAccount(deps: { store: MailStore; reader?: (c: MailCredentials) => MailboxReader; now?: () => Date }) {
  const makeReader = deps.reader ?? imapReader;
  const now = deps.now ?? (() => new Date());
  return async function syncMailAccount(raw: unknown) {
    const { account_id } = SyncPayload.parse(raw);
    const creds = await deps.store.credentials(account_id);
    if (!creds || creds.status !== "active") return; // removed or paused since the job was queued

    const reader = makeReader(creds);
    try {
      const { uidValidity } = await reader.open();
      const lastUid = Number(creds.last_uid) || 0;
      const sameFolder = creds.uid_validity !== null && Number(creds.uid_validity) === uidValidity;
      const floor = sameFolder ? lastUid : 0;
      const found = sameFolder && lastUid > 0
        ? await reader.searchUids({ sinceUid: lastUid })
        : await reader.searchUids({ sinceDate: new Date(now().getTime() - creds.sync_days * 86_400_000) });
      // "n:*" always returns the newest message, even when it is older than n.
      const uids = found.filter((u) => u > floor).sort((a, b) => a - b).slice(-MAX_INITIAL_MESSAGES);
      if (uids.length === 0) {
        await deps.store.record(account_id, uidValidity, floor, []);
        return;
      }
      for (let i = 0; i < uids.length; i += BATCH) {
        const batch = uids.slice(i, i + BATCH);
        const rows: StoredMessage[] = [];
        for await (const m of reader.fetchRaw(batch)) {
          if (m.source) rows.push(await toStoredMessage(m.uid, m.seen, m.source, m.answered ?? false));
        }
        await deps.store.record(account_id, uidValidity, Math.max(floor, ...batch), rows);
      }
    } catch (err) {
      const e = err as Error & { authenticationFailed?: boolean; responseText?: string };
      const authFailed = Boolean(e.authenticationFailed);
      const message = authFailed
        ? "The mail server rejected the username or password. Update the password in Mail settings."
        : `Could not sync: ${e.responseText || e.message}`;
      await deps.store.recordError(account_id, message, authFailed);
      if (!authFailed) throw err; // let the queue retry network problems
    } finally {
      await reader.close().catch(() => {});
    }
  };
}
