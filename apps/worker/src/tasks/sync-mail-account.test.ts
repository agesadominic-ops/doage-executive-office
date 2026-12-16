import { describe, expect, it, vi } from "vitest";
import { makeSyncMailAccount, toStoredMessage, type MailCredentials, type MailboxReader, type StoredMessage } from "./sync-mail-account.ts";

const RAW = Buffer.from(
  [
    "From: Jane Partner <Jane@Bank.example>",
    "To: ceo@doage.example, Ops <ops@doage.example>",
    "Cc: cfo@doage.example",
    "Subject: Prova Help pilot",
    "Message-ID: <abc@bank.example>",
    "Date: Tue, 15 Dec 2026 09:00:00 +0300",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Hello Dominic,",
    "",
    "Can we confirm the pilot dates?",
  ].join("\r\n"),
);

const creds = (over: Partial<MailCredentials> = {}): MailCredentials => ({
  id: "6f1c1e6a-3b52-4f63-9a40-0f7b1d4a5c11",
  email_address: "ceo@doage.example",
  username: "ceo@doage.example",
  password: "pw",
  imap_host: "mail.doage.example",
  imap_port: 993,
  imap_tls: true,
  sync_days: 30,
  uid_validity: null,
  last_uid: 0,
  status: "active",
  ...over,
});

function fakeReader(uids: number[], uidValidity = 42, fail?: Error): MailboxReader & { searched: unknown[] } {
  const searched: unknown[] = [];
  return {
    searched,
    open: async () => {
      if (fail) throw fail;
      return { uidValidity };
    },
    searchUids: async (q) => {
      searched.push(q);
      return uids;
    },
    async *fetchRaw(batch) {
      for (const uid of batch) yield { uid, seen: uid % 2 === 0, source: RAW };
    },
    close: async () => {},
  };
}

describe("toStoredMessage", () => {
  it("extracts sender, recipients, subject, date and a snippet", async () => {
    const m = await toStoredMessage(7, true, RAW);
    expect(m).toMatchObject({
      uid: 7,
      from_address: "jane@bank.example",
      from_name: "Jane Partner",
      to: ["ceo@doage.example", "ops@doage.example"],
      cc: ["cfo@doage.example"],
      subject: "Prova Help pilot",
      message_id: "<abc@bank.example>",
      sent_at: "2026-12-15T06:00:00.000Z",
      is_read: true,
      is_answered: false,
      has_attachments: false,
    });
    expect(m.snippet).toBe("Hello Dominic, Can we confirm the pilot dates?");
  });
});

describe("syncMailAccount", () => {
  const id = "6f1c1e6a-3b52-4f63-9a40-0f7b1d4a5c11";

  it("first sync searches by date and records in batches", async () => {
    const recorded: Array<[number, number, StoredMessage[]]> = [];
    const reader = fakeReader(Array.from({ length: 30 }, (_, i) => i + 1));
    const sync = makeSyncMailAccount({
      store: { credentials: async () => creds(), record: async (_a, v, l, rows) => (recorded.push([v, l, rows]), rows.length), recordError: vi.fn() },
      reader: () => reader,
      now: () => new Date("2026-12-16T00:00:00Z"),
    });
    await sync({ account_id: id });
    expect(reader.searched[0]).toEqual({ sinceDate: new Date("2026-11-16T00:00:00Z") });
    expect(recorded.map(([, last, rows]) => [last, rows.length])).toEqual([[25, 25], [30, 5]]);
  });

  it("later syncs fetch only new UIDs and ignore the server's n:* quirk", async () => {
    const recorded: number[][] = [];
    const reader = fakeReader([40]);
    const sync = makeSyncMailAccount({
      store: { credentials: async () => creds({ uid_validity: "42", last_uid: "40" }), record: async (_a, _v, _l, rows) => (recorded.push(rows.map((r) => r.uid)), 0), recordError: vi.fn() },
      reader: () => reader,
    });
    await sync({ account_id: id });
    expect(reader.searched[0]).toEqual({ sinceUid: 40 });
    expect(recorded).toEqual([[]]);
  });

  it("records a bad password without retrying, and rethrows network errors", async () => {
    const recordError = vi.fn();
    const authErr = Object.assign(new Error("auth"), { authenticationFailed: true });
    const store = { credentials: async () => creds(), record: vi.fn(), recordError };
    await makeSyncMailAccount({ store, reader: () => fakeReader([], 1, authErr) })({ account_id: id });
    expect(recordError).toHaveBeenCalledWith(id, expect.stringMatching(/password/), true);

    await expect(makeSyncMailAccount({ store, reader: () => fakeReader([], 1, new Error("ETIMEDOUT")) })({ account_id: id })).rejects.toThrow("ETIMEDOUT");
    expect(recordError).toHaveBeenLastCalledWith(id, "Could not sync: ETIMEDOUT", false);
  });

  it("skips paused or removed mailboxes", async () => {
    const reader = vi.fn();
    await makeSyncMailAccount({ store: { credentials: async () => creds({ status: "paused" }), record: vi.fn(), recordError: vi.fn() }, reader })({ account_id: id });
    expect(reader).not.toHaveBeenCalled();
  });
});
