"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { defaultMailHost, testMailServer } from "@/lib/mail";

const BACK = "/settings/mail";
const MFA_WINDOW_SECONDS = 10 * 60;

const host = z.string().regex(/^[A-Za-z0-9.-]+$/, "Server names may only contain letters, numbers, dots and dashes.");
const AddSchema = z.object({
  email: z.string().email("Enter a valid email address."),
  label: z.string().max(80),
  username: z.string().min(1),
  password: z.string().min(1, "Enter the mailbox password."),
  imapHost: host,
  imapPort: z.coerce.number().int().min(1).max(65535),
  smtpHost: host,
  smtpPort: z.coerce.number().int().min(1).max(65535),
});

async function requireFreshMfa() {
  const office = await requireOffice();
  if (office.lastMfaAt === null || Date.now() / 1000 - office.lastMfaAt > MFA_WINDOW_SECONDS) {
    fail(BACK, "For your security, confirm your authenticator code first, then try again.");
  }
  return office;
}

export async function addMailAccount(form: FormData) {
  const office = await requireFreshMfa();
  if (!office.can("mail.read")) fail(BACK, "Your role cannot connect mailboxes.");
  const email = str(form, "email").toLowerCase();
  const parsed = AddSchema.safeParse({
    email,
    label: str(form, "label"),
    username: str(form, "username") || email,
    password: typeof form.get("password") === "string" ? (form.get("password") as string) : "",
    imapHost: str(form, "imap_host") || defaultMailHost(email),
    imapPort: str(form, "imap_port") || "993",
    smtpHost: str(form, "smtp_host") || defaultMailHost(email),
    smtpPort: str(form, "smtp_port") || "465",
  });
  if (!parsed.success) fail(BACK, parsed.error.issues[0]?.message ?? "Some details are missing.");
  const d = parsed.data;

  const test = await testMailServer(d);
  if (!test.ok) fail(BACK, test.message);

  const { error } = await office.supabase.rpc("add_mail_account", {
    p_org: office.org.id,
    p_email: d.email,
    p_username: d.username,
    p_password: d.password,
    p_imap_host: d.imapHost,
    p_imap_port: d.imapPort,
    p_smtp_host: d.smtpHost,
    p_smtp_port: d.smtpPort,
    p_label: d.label || null,
  });
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  done(BACK, `Connected ${d.email}. The first sync brings in the last 30 days of your inbox at the next scheduled run.`);
}

export async function changeMailPassword(form: FormData) {
  const office = await requireFreshMfa();
  const id = str(form, "id");
  const password = typeof form.get("password") === "string" ? (form.get("password") as string) : "";
  if (!password) fail(BACK, "Enter the new password.");
  const { data: account } = await office.supabase
    .from("mail_accounts")
    .select("username, imap_host, imap_port, smtp_host, smtp_port")
    .eq("id", id)
    .single<{ username: string; imap_host: string; imap_port: number; smtp_host: string; smtp_port: number }>();
  if (!account) fail(BACK, "That mailbox was not found.");
  const test = await testMailServer({
    username: account.username, password, imapHost: account.imap_host, imapPort: account.imap_port, smtpHost: account.smtp_host, smtpPort: account.smtp_port,
  });
  if (!test.ok) fail(BACK, test.message);
  const { error } = await office.supabase.rpc("update_mail_account_password", { p_account: id, p_password: password });
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  done(BACK, "Password updated. Syncing will resume at the next scheduled run.");
}

export async function setMailAccountStatus(form: FormData) {
  const office = await requireOffice();
  const status = str(form, "status");
  if (status !== "active" && status !== "paused") fail(BACK, "Unknown status.");
  const { error } = await office.supabase.from("mail_accounts").update({ status }).eq("id", str(form, "id"));
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  done(BACK, status === "paused" ? "Syncing paused." : "Syncing resumed.");
}

export async function setMailAccountBusiness(form: FormData) {
  const office = await requireOffice();
  const businessId = str(form, "business_id") || null;
  if (businessId && !office.businesses.some((b) => b.id === businessId)) fail(BACK, "That business was not found.");
  const { error, count } = await office.supabase.from("mail_accounts").update({ business_id: businessId }, { count: "exact" }).eq("id", str(form, "id"));
  if (error) fail(BACK, explain(error));
  if (!count) fail(BACK, "Only the person who connected a mailbox can change it.");
  revalidatePath(BACK);
  revalidatePath("/matters");
  done(BACK, "Mailbox business saved. Its open matters moved with it.");
}

export async function removeMailAccount(form: FormData) {
  const office = await requireOffice();
  const { error, count } = await office.supabase.from("mail_accounts").delete({ count: "exact" }).eq("id", str(form, "id"));
  if (error) fail(BACK, explain(error));
  if (!count) fail(BACK, "Only the person who connected a mailbox can remove it.");
  revalidatePath(BACK);
  done(BACK, "Mailbox removed. Its stored password and synced mail have been deleted.");
}

export async function setSystemSender(form: FormData) {
  const office = await requireOffice();
  const id = str(form, "account_id");
  if (id && !/^[0-9a-f-]{36}$/.test(id)) fail(BACK, "That mailbox was not found.");
  const { error } = await office.supabase.rpc("set_system_sender", { p_org: office.org.id, p_account: id || null });
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  done(BACK, id ? "Sending mailbox saved. Waiting emails are being sent now." : "System email turned off. Emails will wait until you choose a mailbox.");
}

export async function setBusinessSender(form: FormData) {
  const office = await requireOffice();
  const business = str(form, "business_id");
  const id = str(form, "account_id");
  if (!office.businesses.some((b) => b.id === business)) fail(BACK, "That business was not found.");
  if (id && !/^[0-9a-f-]{36}$/.test(id)) fail(BACK, "That mailbox was not found.");
  const { error } = await office.supabase.rpc("set_business_sender", { p_business: business, p_account: id || null });
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  const name = office.businesses.find((b) => b.id === business)?.name ?? "This business";
  done(BACK, id ? `${name} now sends its emails from its own mailbox.` : `${name} now uses the main mailbox.`);
}
