import "server-only";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";

export type MailServerSettings = {
  username: string;
  password: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
};

/** Guesses cPanel's usual host for an address: mail.<domain>. */
export function defaultMailHost(email: string) {
  const domain = email.split("@")[1]?.toLowerCase().trim();
  return domain ? `mail.${domain}` : "";
}

/**
 * Signs in to IMAP and SMTP with the given details and signs out again, so a wrong
 * password or host is caught before anything is saved. Nothing is stored here.
 */
export async function testMailServer(s: MailServerSettings): Promise<{ ok: true } | { ok: false; message: string }> {
  const imap = new ImapFlow({
    host: s.imapHost,
    port: s.imapPort,
    secure: s.imapPort === 993,
    auth: { user: s.username, pass: s.password },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });
  try {
    await imap.connect();
    await imap.logout();
  } catch (err) {
    imap.close();
    const e = err as Error & { authenticationFailed?: boolean; code?: string };
    if (e.authenticationFailed) return { ok: false, message: "The mail server rejected the username or password (IMAP)." };
    if (e.code === "ENOTFOUND") return { ok: false, message: `Could not find the mail server ${s.imapHost}. Check the incoming server name.` };
    return { ok: false, message: `Could not connect to ${s.imapHost}:${s.imapPort} (${e.code ?? e.message}).` };
  }

  const smtp = nodemailer.createTransport({
    host: s.smtpHost,
    port: s.smtpPort,
    secure: s.smtpPort === 465,
    auth: { user: s.username, pass: s.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    tls: { rejectUnauthorized: true },
  });
  try {
    await smtp.verify();
  } catch (err) {
    const e = err as Error & { code?: string; responseCode?: number };
    if (e.code === "EAUTH") return { ok: false, message: "Incoming mail works, but the outgoing (SMTP) server rejected the login." };
    return { ok: false, message: `Incoming mail works, but could not connect to ${s.smtpHost}:${s.smtpPort} (${e.code ?? e.message}).` };
  } finally {
    smtp.close();
  }
  return { ok: true };
}
