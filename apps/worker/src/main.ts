import nodemailer from "nodemailer";
import pg from "pg";
import { run, type Task } from "graphile-worker";
import { loadConfig } from "./config.ts";
import { makeSendInvitationEmail } from "./tasks/send-invitation-email.ts";

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: config.WORKER_CONCURRENCY + 2 });
pool.on("error", (err) => console.error("Database pool error", err));
const mailer = nodemailer.createTransport({
  host: config.SMTP_HOST,
  port: config.SMTP_PORT,
  secure: config.SMTP_SECURE,
  auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD },
  tls: { rejectUnauthorized: true },
});

const sendInvitationEmail = makeSendInvitationEmail({
  mailer,
  from: config.MAIL_FROM,
  appUrl: config.APP_URL,
  recordDelivery: async (id, ok, error) => {
    await pool.query("select app.record_invitation_delivery($1, $2, $3)", [id, ok, error ?? null]);
  },
});

const taskList: Record<string, Task> = {
  send_invitation_email: async (payload) => sendInvitationEmail(payload),
};

const runner = await run({ pgPool: pool, concurrency: config.WORKER_CONCURRENCY, noHandleSignals: false, pollInterval: 2000, taskList });
console.log(`DOAGE worker running with ${Object.keys(taskList).length} task(s)`);
await runner.promise;
await pool.end();
