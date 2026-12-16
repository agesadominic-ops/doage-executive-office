import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, assistant: Session, colleague: Session, outsider: Session;
let org: string, otherOrg: string, account: string, assistantMs: string;

async function asWorker<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role doage_worker");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (err) {
    await c.query("rollback").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "MailOwner");
  assistant = await createUser(pool, "MailAssistant");
  colleague = await createUser(pool, "MailColleague");
  outsider = await createUser(pool, "MailOutsider");
  org = await createOrg(pool, owner, "mail-org");
  otherOrg = await createOrg(pool, outsider, "mail-other");
  assistantMs = await addMember(pool, org, assistant, "assistant");
  await addMember(pool, org, colleague, "admin");
  account = await asUser(pool, owner, async (c) => {
    const r = await c.query(
      "select public.add_mail_account($1, 'ceo@doage.example', 'ceo@doage.example', 'S3cret-pass!', 'mail.doage.example', 993, 'mail.doage.example', 465, 'CEO') as id",
      [org],
    );
    return r.rows[0].id as string;
  });
});

afterAll(async () => {
  await pool.end();
});

describe("mail accounts", () => {
  it("keeps the password only in the vault and out of users' reach", async () => {
    const row = await pool.query("select secret_id from public.mail_accounts where id = $1", [account]);
    const secret = await pool.query("select decrypted_secret from vault.decrypted_secrets where id = $1", [row.rows[0].secret_id]);
    expect(secret.rows[0].decrypted_secret).toBe("S3cret-pass!");
    await expect(probe(pool, owner, (c) => c.query("select secret_id from public.mail_accounts"))).rejects.toThrow(/permission denied/);
    await expect(probe(pool, owner, (c) => c.query("select app.mail_account_credentials($1)", [account]))).rejects.toThrow(/permission denied/);
    await expect(probe(pool, owner, (c) => c.query("select 1 from vault.decrypted_secrets"))).rejects.toThrow(/permission denied/);
  });

  it("shows a mailbox to its owner only, until access is granted", async () => {
    const mine = await probe(pool, owner, (c) => c.query("select id from public.mail_accounts"));
    expect(mine.rows.map((r) => r.id)).toEqual([account]);
    for (const other of [assistant, colleague, outsider]) {
      const r = await probe(pool, other, (c) => c.query("select id from public.mail_accounts"));
      expect(r.rowCount).toBe(0);
    }
    await pool.query(
      "insert into public.access_grants (org_id, grantee_membership_id, resource_type, resource_id, permissions) values ($1, $2, 'mail_account', $3, '{mail.read}')",
      [org, assistantMs, account],
    );
    const granted = await probe(pool, assistant, (c) => c.query("select id from public.mail_accounts"));
    expect(granted.rowCount).toBe(1);
  });

  it("queues a sync and lets only the worker read credentials and store messages", async () => {
    const job = await pool.query("select 1 from graphile_worker._private_jobs where key = $1", [`mail-sync:${account}`]);
    expect(job.rowCount).toBe(1);
    const creds = await asWorker((c) => c.query("select * from app.mail_account_credentials($1)", [account]));
    expect(creds.rows[0].password).toBe("S3cret-pass!");
    await expect(asWorker((c) => c.query("select 1 from public.mail_accounts"))).rejects.toThrow(/permission denied/);

    const messages = [
      { uid: 7, subject: "Prova Help pilot", from_address: "Partner@Bank.example", from_name: "Partner", to: ["ceo@doage.example"], sent_at: "2026-12-15T09:00:00Z", snippet: "Hello", body_text: "Hello there" },
      { uid: 9, subject: "Devicera terms", from_address: "a@b.example", to: [], sent_at: "2026-12-16T09:00:00Z" },
    ];
    const n = await asWorker((c) => c.query("select app.record_mail_messages($1, 111, 9, $2) as n", [account, JSON.stringify(messages)]));
    expect(n.rows[0].n).toBe(2);
    const again = await asWorker((c) => c.query("select app.record_mail_messages($1, 111, 9, $2) as n", [account, JSON.stringify(messages)]));
    expect(again.rows[0].n).toBe(0);

    const seen = await probe(pool, owner, (c) => c.query("select subject, from_address from public.mail_messages order by uid"));
    expect(seen.rows).toEqual([
      { subject: "Prova Help pilot", from_address: "partner@bank.example" },
      { subject: "Devicera terms", from_address: "a@b.example" },
    ]);
    const outsiderSees = await probe(pool, outsider, (c) => c.query("select 1 from public.mail_messages"));
    expect(outsiderSees.rowCount).toBe(0);
  });

  it("enforces the plan's mailbox limit", async () => {
    const solo = await createUser(pool, "MailSolo");
    const soloOrg = await createOrg(pool, solo, "mail-solo", "executive_starter");
    const add = (email: string) =>
      asUser(pool, solo, (c) => c.query("select public.add_mail_account($1, $2, $2, 'pw', 'mail.x.example', 993, 'mail.x.example', 465)", [soloOrg, email]));
    await add("one@x.example");
    await expect(add("two@x.example")).rejects.toThrow(/plan limit/);
  });

  it("removes the stored password when the mailbox is deleted", async () => {
    const id = await asUser(pool, owner, async (c) => {
      const r = await c.query("select public.add_mail_account($1, 'ops@doage.example', 'ops@doage.example', 'pw2', 'mail.doage.example', 993, 'mail.doage.example', 465) as id", [org]);
      return r.rows[0].id as string;
    });
    const secretId = (await pool.query("select secret_id from public.mail_accounts where id = $1", [id])).rows[0].secret_id;
    await asUser(pool, owner, (c) => c.query("delete from public.mail_accounts where id = $1", [id]));
    const left = await pool.query("select 1 from vault.secrets where id = $1", [secretId]);
    expect(left.rowCount).toBe(0);
    void otherOrg;
  });
});
