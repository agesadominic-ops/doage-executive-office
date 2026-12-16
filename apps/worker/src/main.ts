// Background worker. Runs continuously, or with --once (for a scheduled job such as
// GitHub Actions) it queues a sync for every mailbox, works through the queue and exits.
import nodemailer from "nodemailer";
import pg from "pg";
import { run, runOnce, type Task } from "graphile-worker";
import { loadConfig } from "./config.ts";
import { makeSendInvitationEmail } from "./tasks/send-invitation-email.ts";
import { makeSyncMailAccount, type MailCredentials } from "./tasks/sync-mail-account.ts";

const once = process.argv.includes("--once");
const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: config.WORKER_CONCURRENCY + 2 });
pool.on("error", (err) => console.error("Database pool error", err));

const recordDelivery = async (id: string, ok: boolean, error?: string) => {
  await pool.query("select app.record_invitation_delivery($1, $2, $3)", [id, ok, error ?? null]);
};

let sendInvitation: (payload: unknown) => Promise<void>;
if (config.SMTP_HOST && config.SMTP_USER && config.SMTP_PASSWORD && config.MAIL_FROM) {
  const mailer = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD },
    tls: { rejectUnauthorized: true },
  });
  sendInvitation = makeSendInvitationEmail({ mailer, from: config.MAIL_FROM, appUrl: config.APP_URL, recordDelivery });
} else {
  sendInvitation = async (payload) => {
    const id = (payload as { invitation_id?: string }).invitation_id;
    if (id) await recordDelivery(id, false, "No system mailer is configured; share the invitation link another way.");
  };
}

const syncMailAccount = makeSyncMailAccount({
  store: {
    credentials: async (id) => (await pool.query<MailCredentials>("select * from app.mail_account_credentials($1)", [id])).rows[0] ?? null,
    record: async (id, uidValidity, lastUid, messages) =>
      (await pool.query<{ n: number }>("select app.record_mail_messages($1, $2, $3, $4) as n", [id, uidValidity, lastUid, JSON.stringify(messages)])).rows[0]!.n,
    recordError: async (id, error, authFailed) => {
      await pool.query("select app.record_mail_sync_error($1, $2, $3)", [id, error, authFailed]);
    },
  },
});

const taskList: Record<string, Task> = {
  send_invitation_email: async (payload) => sendInvitation(payload),
  sync_mail_account: async (payload) => syncMailAccount(payload),
};

if (once) {
  const queued = (await pool.query<{ n: number }>("select app.enqueue_mail_syncs() as n")).rows[0]!.n;
  console.log(`Queued sync for ${queued} mailbox(es)`);
  await runOnce({ pgPool: pool, concurrency: config.WORKER_CONCURRENCY, taskList });
  console.log("Queue drained");
} else {
  const runner = await run({ pgPool: pool, concurrency: config.WORKER_CONCURRENCY, noHandleSignals: false, pollInterval: 2000, taskList });
  console.log(`DOAGE worker running with ${Object.keys(taskList).length} task(s)`);
  await runner.promise;
}
await pool.end();
