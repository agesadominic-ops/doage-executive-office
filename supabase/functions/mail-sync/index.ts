// Supabase Edge Function: syncs one mailbox's INBOX into mail_messages.
// Called by pg_cron (through pg_net) every few minutes, one request per active mailbox,
// and right after a mailbox is added. Each call handles a small batch so it stays within
// the free plan's CPU limit; the next call carries on from the last stored UID.
import postgres from "npm:postgres@3.4.7";
import { ImapFlow } from "npm:imapflow@2.15.0";
import { simpleParser } from "npm:mailparser@3.15.5";

const BATCH = 10;
const MAX_SOURCE_BYTES = 200 * 1024;
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });

type Creds = {
  id: string;
  username: string;
  password: string;
  imap_host: string;
  imap_port: number;
  imap_tls: boolean;
  sync_days: number;
  uid_validity: string | null;
  last_uid: string;
  status: string;
};

function addresses(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.flatMap((a: { value: Array<{ address?: string }> }) =>
    a.value.map((v) => v.address?.toLowerCase()).filter((x): x is string => Boolean(x)),
  );
}

function clean(text: string | null | undefined) {
  if (!text) return null;
  return text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() || null;
}

async function toRow(uid: number, flags: Set<string> | undefined, source: Uint8Array) {
  const p = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true });
  const from = p.from?.value[0];
  const body = clean(p.text) ?? clean(typeof p.html === "string" ? p.html.replace(/<[^>]+>/g, " ") : null);
  return {
    uid,
    message_id: p.messageId ?? null,
    in_reply_to: typeof p.inReplyTo === "string" ? p.inReplyTo : null,
    from_address: from?.address?.toLowerCase() ?? null,
    from_name: from?.name || null,
    to: addresses(p.to),
    cc: addresses(p.cc),
    subject: p.subject ?? null,
    sent_at: p.date && !Number.isNaN(p.date.getTime()) ? p.date.toISOString() : null,
    snippet: body ? body.replace(/\s+/g, " ").slice(0, 280) : null,
    body_text: body ? body.slice(0, 50_000) : null,
    has_attachments: p.attachments.some((a: { contentDisposition?: string }) => a.contentDisposition === "attachment"),
    is_read: flags?.has("\\Seen") ?? false,
    is_answered: flags?.has("\\Answered") ?? false,
  };
}

async function authorised(req: Request) {
  const token = req.headers.get("x-sync-token") ?? "";
  if (!token) return false;
  const [row] = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'mail_sync_token'`;
  return Boolean(row) && row.decrypted_secret === token;
}

async function syncAccount(accountId: string) {
  const [c] = await sql<Creds[]>`select * from app.mail_account_credentials(${accountId})`;
  if (!c || c.status !== "active") return { skipped: true };

  const client = new ImapFlow({
    host: c.imap_host,
    port: c.imap_port,
    secure: c.imap_tls,
    auth: { user: c.username, pass: c.password },
    logger: false,
    connectionTimeout: 20_000,
    socketTimeout: 60_000,
  });
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      const uidValidity = Number(client.mailbox ? client.mailbox.uidValidity : 0);
      const lastUid = Number(c.last_uid) || 0;
      const sameFolder = c.uid_validity !== null && Number(c.uid_validity) === uidValidity;
      const floor = sameFolder ? lastUid : 0;
      const query = sameFolder && lastUid > 0
        ? { uid: `${lastUid + 1}:*` }
        : { since: new Date(Date.now() - c.sync_days * 86_400_000) };
      const found = (await client.search(query, { uid: true })) || [];
      const pending = found.filter((u: number) => u > floor).sort((a: number, b: number) => a - b);
      const batch = pending.slice(0, BATCH);
      const rows = [];
      if (batch.length) {
        for await (const m of client.fetch(batch, { uid: true, flags: true, source: { maxLength: MAX_SOURCE_BYTES } }, { uid: true })) {
          if (m.source) rows.push(await toRow(m.uid, m.flags, m.source));
        }
      }
      const newLast = batch.length ? Math.max(floor, ...batch) : floor;
      const [{ n }] = await sql`select app.record_mail_messages(${accountId}, ${uidValidity}, ${newLast}, ${sql.json(rows)}) as n`;
      const remaining = pending.length - batch.length;
      // More to fetch: queue the next batch now instead of waiting for the schedule.
      if (remaining > 0) {
        await sql`select app.request_mail_sync(${accountId})`;
      } else {
        // Caught up: refresh read/answered flags for recent mail, so replies sent from any
        // mail client move matters to Awaiting External Response.
        const recent = (await client.search({ since: new Date(Date.now() - c.sync_days * 86_400_000) }, { uid: true })) || [];
        if (recent.length) {
          const flags = [];
          for await (const m of client.fetch(recent, { uid: true, flags: true }, { uid: true })) {
            flags.push({ uid: m.uid, seen: m.flags?.has("\\Seen") ?? false, answered: m.flags?.has("\\Answered") ?? false });
          }
          await sql`select app.record_mail_flags(${accountId}, ${sql.json(flags)})`;
        }
      }
      return { stored: n, remaining };
    } finally {
      lock.release();
    }
  } catch (err) {
    const e = err as Error & { authenticationFailed?: boolean; responseText?: string };
    const auth = Boolean(e.authenticationFailed);
    const message = auth
      ? "The mail server rejected the username or password. Update the password in Mail accounts."
      : `Could not sync: ${e.responseText || e.message}`;
    await sql`select app.record_mail_sync_error(${accountId}, ${message}, ${auth})`;
    return { error: message };
  } finally {
    await client.logout().catch(() => client.close());
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await authorised(req))) return new Response("Forbidden", { status: 403 });
  const body = await req.json().catch(() => ({}));
  const id = typeof body.account_id === "string" && /^[0-9a-f-]{36}$/i.test(body.account_id) ? body.account_id : null;
  if (!id) return new Response("account_id required", { status: 400 });
  const result = await syncAccount(id);
  return Response.json({ account_id: id, ...result });
});
