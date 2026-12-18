// Supabase Edge Function: sends queued system email (booking notices, invitations) from the
// organisation's chosen mailbox over SMTP. Woken by app.request_mail_send() when mail is queued,
// and every five minutes by pg_cron while anything is due. Port 465 (SSL) is used: Supabase
// blocks outbound 25 and 587.
import postgres from "npm:postgres@3.4.7";
import nodemailer from "npm:nodemailer@6.9.16";
import { calendarFileFor } from "./ics.ts";

const APP_URL = (Deno.env.get("APP_URL") ?? "https://office.doage.co.ke").replace(/\/$/, "");
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });

type Email = { id: string; org_id: string; business_id: string | null; kind: string; to_address: string; payload: Record<string, unknown>; attempts: number };
type Sender = { email_address: string; display_name: string; username: string; password: string; smtp_host: string; smtp_port: number; smtp_tls: boolean };

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const ROLE_NAMES: Record<string, string> = { owner: "an owner", admin: "an administrator", executive: "an executive", assistant: "an executive assistant", member: "a team member", viewer: "a viewer" };

function when(p: Record<string, unknown>) {
  // Invitations and issue emails have no meeting time.
  if (!p.starts_at || !p.ends_at) return "";
  const tz = String(p.timezone || "Africa/Nairobi");
  const start = new Date(String(p.starts_at));
  const end = new Date(String(p.ends_at));
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: tz }).format(start);
  const t = (d: Date) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(d);
  return `${day}, ${t(start)} to ${t(end)} (${tz.replace(/_/g, " ")})`;
}

// Only logos from this project's public logo bucket go into email, never an arbitrary address.
const LOGO_PREFIX = `${(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "")}/storage/v1/object/public/brand-logos/`;
let currentLogo: string | null = null;
const safeLogo = (url: unknown) => (typeof url === "string" && LOGO_PREFIX.length > 40 && url.startsWith(LOGO_PREFIX) ? url : null);

function layout(org: string, paragraphs: string[], button?: { href: string; label: string }, footer?: string) {
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px">${p}</p>`).join("");
  const cta = button ? `<p style="margin:26px 0"><a href="${esc(button.href)}" style="background:#0E1A2B;color:#F4EFE4;padding:12px 20px;border-radius:8px;text-decoration:none">${esc(button.label)}</a></p>` : "";
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;background:#F7F4EC;padding:28px;color:#141C2B;font-size:15px;line-height:1.5">
<div style="max-width:540px;margin:auto;background:#fff;border:1px solid #DDD8CB;border-radius:12px;padding:30px">
${currentLogo ? `<p style="margin:0 0 14px"><img src="${esc(currentLogo)}" alt="${esc(org)}" style="max-height:56px;max-width:220px"></p>` : ""}<p style="font-family:Georgia,serif;font-size:21px;color:#0E1A2B;margin:0 0 18px">${esc(org)}</p>${body}${cta}
${footer ? `<p style="font-size:13px;color:#3C4658;margin:18px 0 0">${footer}</p>` : ""}</div></body></html>`;
}

const strip = (html: string) => html.replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g, "$2: $1").replace(/<br\s*\/?>/g, "\n").replace(/<\/t[dh]>/g, "  ").replace(/<\/tr>/g, "\n").replace(/<li[^>]*>/g, "- ").replace(/<\/li>/g, "\n").replace(/<\/p>/g, "\n\n").replace(/<[^>]+>/g, "")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, "\n\n").trim();

export function render(e: Email, org: string, orgLogo: string | null = null) {
  const p = e.payload;
  currentLogo = safeLogo(p.logo_url) ?? safeLogo(orgLogo);
  const manage = p.token ? `${APP_URL}/book/manage/${p.booking_id}?t=${p.token}` : null;
  const meeting = `<strong>${esc(p.meeting)}</strong> with ${esc(p.host_name)}`;
  const at = esc(when(p));
  const where = p.location ? `Where: ${esc(p.location)}` : "";
  let subject = "";
  let html = "";
  switch (e.kind) {
    case "invitation": {
      const link = `${APP_URL}/invite/${p.token}`;
      const who = p.inviter_name ? `${esc(p.inviter_name)} has` : "You have been";
      const names = Array.isArray(p.businesses) ? (p.businesses as unknown[]).map(String).filter(Boolean) : [];
      const target = names.length === 0 ? String(p.organisation_name)
        : names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
      subject = `Join ${target} on DOAGE Executive Office`;
      html = layout(target, [`${who} invited you to join <strong>${esc(target)}</strong> on DOAGE Executive Office as ${esc(ROLE_NAMES[String(p.role_key)] ?? "a member")}.`,
        "Open the button below, create your password with this email address, and you are in. There is nothing to set up."],
        { href: link, label: `Join ${target}` },
        `The link works only for this email address and expires in 7 days. If you were not expecting this, you can ignore this email.${names.length ? ` ${esc(target)} ${names.length > 1 ? "are" : "is"} part of ${esc(p.organisation_name)}.` : ""}`);
      break;
    }
    case "password_reset":
      subject = "Reset your DOAGE Executive Office password";
      html = layout(org, [`Dear ${esc(p.name || "colleague")},`,
        "Someone asked to reset the password for your DOAGE Executive Office account. Choose a new password with the button below.",
        ...(p.code ? [`Or go to the sign-in page, choose <strong>Forgot password?</strong> then <strong>Enter it</strong>, and type this code:<br><span style="font-size:26px;letter-spacing:6px;font-weight:600">${esc(p.code)}</span>`] : [])],
        { href: String(p.link), label: "Choose a new password" },
        "The link and code work once and expire in one hour. Only the newest reset email works. If you did not ask for this, ignore this email: your password stays the same.");
      break;
    case "booking_received":
      subject = `Request received: ${p.meeting} on ${when(p)}`;
      html = layout(org, [`Dear ${esc(p.guest_name)},`, `Thank you. Your request for ${meeting} has been received and will be confirmed by email.`, `When: ${at}`, where].filter(Boolean),
        manage ? { href: manage, label: "View or cancel your request" } : undefined, "Keep this email: the button above is your private link to this booking.");
      break;
    case "booking_confirmed":
      subject = `Confirmed: ${p.meeting} on ${when(p)}`;
      html = layout(org, [`Dear ${esc(p.guest_name)},`, `Your meeting is confirmed: ${meeting}.`, `When: ${at}`, where].filter(Boolean),
        manage ? { href: manage, label: "View or cancel" } : undefined, manage ? "Keep this email: the button above is your private link to this booking." : "To change or cancel, use the link in your first email.");
      break;
    case "booking_declined":
      subject = `Your meeting request: ${p.meeting}`;
      html = layout(org, [`Dear ${esc(p.guest_name)},`, `Thank you for your request for ${meeting} on ${at}. Unfortunately this time cannot be accommodated.`, `You are welcome to choose another time on the booking page.`]);
      break;
    case "booking_cancelled":
      subject = `Cancelled: ${p.meeting} on ${when(p)}`;
      html = layout(org, [`Dear ${esc(p.guest_name)},`, `Your meeting (${meeting} on ${at}) has been cancelled. We apologise for any inconvenience.`]);
      break;
    case "booking_request_host":
      subject = `${p.status === "confirmed" ? "New meeting" : "New meeting request"}: ${p.guest_name}, ${when(p)}`;
      html = layout(org, [`${esc(p.guest_name)} (${esc(p.guest_email)}) ${p.status === "confirmed" ? "booked" : "asked for"} <strong>${esc(p.meeting)}</strong> on ${at}.`,
        p.guest_note ? `Their note: “${esc(p.guest_note)}”` : "", p.status === "confirmed" ? "" : "Confirm or decline it in Booking."].filter(Boolean),
        { href: `${APP_URL}/booking`, label: "Open Booking" });
      break;
    case "booking_calendar_host":
      subject = `${p.action === "cancelled" ? "Cancelled" : "Confirmed"}: ${p.meeting} with ${p.guest_name}, ${when(p)}`;
      html = layout(org, [p.action === "cancelled"
        ? `You cancelled <strong>${esc(p.meeting)}</strong> with ${esc(p.guest_name)} on ${at}. ${esc(p.guest_name)} has been told.`
        : `You confirmed <strong>${esc(p.meeting)}</strong> with ${esc(p.guest_name)} (${esc(p.guest_email)}) on ${at}. ${esc(p.guest_name)} has been told.`,
        p.action === "cancelled" ? "The attached file removes it from your calendar." : "Open the attached file to add it to your calendar."]);
      break;
    case "meeting_invite": {
      subject = `Invitation: ${p.title}, ${when(p)}`;
      html = layout(String(p.organisation_name || org), [`Dear ${esc(p.guest_name || "colleague")},`,
        `${esc(p.host_name)} invites you to <strong>${esc(p.title)}</strong>.`, `When: ${at}`, where,
        p.agenda ? `Agenda: ${esc(p.agenda).replace(/\n/g, "<br>")}` : ""].filter(Boolean), undefined,
        `Open the attached invitation to add it to your calendar. To reply, write to ${esc(p.host_name)} at ${esc(p.host_email)}.`);
      break;
    }
    case "meeting_invite_cancelled":
      subject = `Cancelled: ${p.title}, ${when(p)}`;
      html = layout(String(p.organisation_name || org), [`Dear ${esc(p.guest_name || "colleague")},`,
        `${esc(p.host_name)} has cancelled <strong>${esc(p.title)}</strong> on ${at}. We apologise for any inconvenience.`], undefined,
        "The attached file removes it from your calendar.");
      break;
    case "meeting_invite_host": {
      const names = Array.isArray(p.guests) ? (p.guests as Array<{ name?: string; email: string }>).map((g) => esc(g.name ? `${g.name} (${g.email})` : g.email)).join(", ") : "";
      subject = `${p.action === "cancelled" ? "Cancelled" : "Scheduled"}: ${p.title}, ${when(p)}`;
      html = layout(org, [p.action === "cancelled"
        ? `You cancelled <strong>${esc(p.title)}</strong> on ${at}. Everyone invited has been told: ${names}.`
        : `<strong>${esc(p.title)}</strong> is scheduled for ${at}. Invitations went to ${names}.`, where].filter(Boolean),
        { href: `${APP_URL}/booking`, label: "Open Booking" },
        p.action === "cancelled" ? "The attached file removes it from your calendar." : "Open the attached file to add it to your calendar.");
      break;
    }
    case "booking_cancelled_host":
      subject = `Cancelled by guest: ${p.guest_name}, ${when(p)}`;
      html = layout(org, [`${esc(p.guest_name)} (${esc(p.guest_email)}) cancelled <strong>${esc(p.meeting)}</strong> on ${at}. The time is free again.`]);
      break;
    case "issue_assigned": {
      const due = p.due_date ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${p.due_date}T12:00:00Z`)) : "";
      subject = `Issue for you: ${p.title}${p.project ? ` (${p.project})` : ""}`;
      html = layout(String(p.business || org), [
        `Dear ${esc(p.assignee_name || "colleague")},`,
        `${esc(p.sender_name || org)} has assigned you an issue on the project <strong>${esc(p.project)}</strong>${p.business ? ` for ${esc(p.business)}` : ""}.`,
        `<strong>${esc(p.title)}</strong>${p.priority && p.priority !== "normal" ? ` · ${esc(String(p.priority).replace(/^./, (c) => c.toUpperCase()))} priority` : ""}${due ? ` · Due ${esc(due)}` : ""}`,
        p.description ? esc(p.description).replace(/\n/g, "<br>") : "",
        p.note ? `Note: ${esc(p.note).replace(/\n/g, "<br>")}` : "",
      ].filter(Boolean), undefined, `To reply, answer this email.`);
      break;
    }
    case "task_assigned":
    case "task_update": {
      const due = p.due_date ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${p.due_date}T12:00:00Z`)) : "";
      const status = String(p.status ?? "open").replace(/_/g, " ");
      const assigned = e.kind === "task_assigned";
      subject = assigned ? `Task for you: ${p.title}` : `Update on: ${p.title} (${status})`;
      html = layout(String(p.business || org), [
        `Dear ${esc(p.recipient_name || "colleague")},`,
        assigned
          ? `${esc(p.sender_name || org)} has given you a task${p.business ? ` for ${esc(p.business)}` : ""}.`
          : `${esc(p.sender_name || "Your colleague")} has updated a task. It is now <strong>${esc(status)}</strong>.`,
        `<strong>${esc(p.title)}</strong>${p.priority === "high" || p.priority === "critical" ? ` · ${esc(String(p.priority).replace(/^./, (c) => c.toUpperCase()))} priority` : ""}${due ? ` · Due ${esc(due)}` : ""}`,
        assigned && p.description ? esc(p.description).replace(/\n/g, "<br>") : "",
        p.note ? `${assigned ? "Note" : "Their update"}: ${esc(p.note).replace(/\n/g, "<br>")}` : "",
      ].filter(Boolean), { href: `${APP_URL}/tasks/${p.task_id}`, label: assigned ? "Open the task" : "See the task" },
        assigned ? "Update its status and report back from the task page." : undefined);
      break;
    }
    case "daily_briefing": {
      const day = (d: unknown) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(`${d}T12:00:00Z`));
      type Item = Record<string, unknown>;
      const list = (items: Item[], fn: (i: Item) => string) => `<ul style="margin:0;padding-left:18px">${items.map((i) => `<li style="margin:0 0 4px">${fn(i)}</li>`).join("")}</ul>`;
      const meetings = (p.meetings ?? []) as Item[];
      const tasks = (p.tasks ?? []) as Item[];
      const kpis = (p.kpis ?? []) as Item[];
      const waiting = (p.waiting ?? []) as Item[];
      const followups = (p.followups ?? []) as Item[];
      const section = (title: string, body: string) => `<strong style="color:#0E1A2B">${title}</strong><br>${body}`;
      subject = `Your day: ${[meetings.length ? `${meetings.length} meeting${meetings.length > 1 ? "s" : ""}` : "", tasks.length ? `${tasks.length} task${tasks.length > 1 ? "s" : ""} due` : "", followups.length ? `${followups.length} follow-up${followups.length > 1 ? "s" : ""}` : "", waiting.length ? "items waiting" : ""].filter(Boolean).join(", ") || "your briefing"}`;
      html = layout(org, [
        `Good morning ${esc(p.name)}, here is ${esc(p.date)}.`,
        meetings.length ? section("Meetings today", list(meetings, (m) => `${esc(m.time)} ${esc(m.title)}${m.with ? ` with ${esc(m.with)}` : ""}${m.pending ? " (waiting for you to confirm)" : ""}`)) : "",
        tasks.length ? section("Tasks due", list(tasks, (t) => `${esc(t.title)}${t.overdue ? ` <span style="color:#A23B2A">(overdue since ${esc(day(t.due))})</span>` : " (due today)"}`)) : "",
        kpis.length ? section("Targets needing attention", list(kpis, (k) => `${esc(k.name)}: ${k.status === "off_track" ? '<span style="color:#A23B2A">off track</span>' : '<span style="color:#9A6B12">at risk</span>'}`)) : "",
        followups.length ? section("Deals to follow up", list(followups, (f) => `${esc(f.title)}: ${esc(f.step || "follow up")}${f.overdue ? ` <span style="color:#A23B2A">(since ${esc(day(f.on))})</span>` : ""}`)) : "",
        waiting.length ? section("Waiting for you", list(waiting, (w) => `<a href="${esc(`${APP_URL}${w.url}`)}" style="color:#0E1A2B">${esc(w.label)}: ${esc(w.count)}</a>`)) : "",
      ].filter(Boolean), { href: `${APP_URL}/today`, label: "Open my day" },
        "You get this at 7 AM on days with something to report. Turn it off in Settings > Security and email.");
      break;
    }
    case "weekly_report": {
      type Person = { name: string; done: number; open: number; overdue: number; figures: number };
      const people = (p.people ?? []) as Person[];
      const slipping = (p.slipping ?? []) as Array<{ title: string; owner: string; due: string }>;
      const k = (p.kpis ?? {}) as Record<string, number>;
      const day = (d: unknown) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(new Date(`${d}T12:00:00Z`));
      const cell = "padding:6px 8px;border-bottom:1px solid #EEE9DD;text-align:left";
      const table = `<table style="border-collapse:collapse;width:100%;font-size:14px"><tr><th style="${cell}">Person</th><th style="${cell}">Done</th><th style="${cell}">Open</th><th style="${cell}">Overdue</th><th style="${cell}">Figures</th></tr>${
        people.map((x) => `<tr><td style="${cell}">${esc(x.name)}</td><td style="${cell}">${esc(x.done)}</td><td style="${cell}">${esc(x.open)}</td><td style="${cell}${x.overdue > 0 ? ";color:#A23B2A;font-weight:600" : ""}">${esc(x.overdue)}</td><td style="${cell}">${esc(x.figures)}</td></tr>`).join("")}</table>`;
      subject = `Team report: ${people.reduce((n, x) => n + Number(x.done), 0)} tasks done this week`;
      html = layout(org, [
        `<strong style="color:#0E1A2B">${esc(p.week)}</strong>`,
        table,
        `Targets: ${esc(k.on_track ?? 0)} on track, ${esc(k.at_risk ?? 0)} at risk, ${esc(k.off_track ?? 0)} off track, ${esc(k.no_data ?? 0)} without figures yet.`,
        slipping.length ? `<strong style="color:#0E1A2B">Slipping</strong><br><ul style="margin:0;padding-left:18px">${slipping.map((t) => `<li>${esc(t.title)}, ${esc(t.owner)} (due ${esc(day(t.due))})</li>`).join("")}</ul>` : "Nothing is overdue.",
      ], { href: `${APP_URL}/tasks`, label: "Open Tasks" },
        "Sent on Fridays at 5 PM to owners and admins. Turn it off in Settings > Security and email.");
      break;
    }
    case "request_submitted": {
      const kindLabel = p.kind === "leave" ? "Leave request" : "Expense claim";
      const stage = p.stage === "escalated" ? "escalated" : p.stage === "reminder" ? "reminder" : null;
      subject = stage === "escalated" ? `Escalated to you: ${kindLabel.toLowerCase()} from ${p.name}`
        : stage === "reminder" ? `Waiting over a day: ${kindLabel.toLowerCase()} from ${p.name}` : `${kindLabel} from ${p.name}`;
      html = layout(org, [
        stage === "escalated" ? `${esc(p.name)} has waited more than 3 days for a decision on ${esc(p.what)}. It is now yours to approve or decline.`
          : stage === "reminder" ? `${esc(p.name)} has waited more than a day for a decision on ${esc(p.what)}.`
          : `${esc(p.name)} asks for ${esc(p.what)}.`,
        p.note ? `Their note: “${esc(p.note)}”` : ""].filter(Boolean),
        { href: `${APP_URL}/requests?view=approve`, label: "Approve or decline" },
        stage ? "Requests go to you after one day waiting, and only you can decide them after three." : "You get this because you manage the team.");
      break;
    }
    case "request_decided":
      subject = `${p.what} was ${p.status}`;
      html = layout(org, [`Dear ${esc(p.name)},`, `${esc(p.what)} was <strong>${esc(p.status)}</strong>.`, p.note ? `Reply: “${esc(p.note)}”` : ""].filter(Boolean),
        { href: `${APP_URL}/requests`, label: "See my requests" });
      break;
    default:
      throw new Error(`Unknown email kind ${e.kind}`);
  }
  return { subject, html, text: strip(html) };
}

/** A one-time password reset link and code, made at sending time so they are never stored. */
async function resetLink(email: string) {
  const base = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const res = await fetch(`${base}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ type: "recovery", email }),
  });
  if (!res.ok) throw new Error(`Could not make a reset link (${res.status})`);
  const body = await res.json();
  const hashed = body.hashed_token ?? body.properties?.hashed_token;
  if (!hashed) throw new Error("Could not make a reset link");
  const code = body.email_otp ?? body.properties?.email_otp ?? null;
  // The link opens a page with a button, so a mail scanner opening it does not use it up.
  return { link: `${APP_URL}/auth/confirm?token_hash=${encodeURIComponent(hashed)}&type=recovery&next=${encodeURIComponent("/login/reset")}`, code };
}

async function authorised(req: Request) {
  const token = req.headers.get("x-sync-token") ?? "";
  if (!token) return false;
  const [row] = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'mail_sync_token'`;
  return Boolean(row) && row.decrypted_secret === token;
}

async function run() {
  const emails = await sql<Email[]>`select * from app.claim_outbound_emails(10)`;
  const transports = new Map<string, { t: ReturnType<typeof nodemailer.createTransport>; from: string; org: string; logo: string | null } | null>();
  let sent = 0;
  for (const e of emails) {
    try {
      // Each business may send from its own mailbox; otherwise the organisation's is used.
      const key = `${e.org_id}:${e.business_id ?? ""}`;
      if (!transports.has(key)) {
        const [s] = await sql<Sender[]>`select * from app.sender_credentials(${e.org_id}, ${e.business_id})`;
        const [o] = await sql<{ logo: string | null }[]>`select coalesce((select settings ->> 'logo_url' from public.businesses where id = ${e.business_id}),
          branding ->> 'logo_url') as logo from public.organisations where id = ${e.org_id}`;
        transports.set(key, s ? {
          t: nodemailer.createTransport({ host: s.smtp_host, port: s.smtp_port, secure: s.smtp_port === 465 || s.smtp_tls,
            auth: { user: s.username, pass: s.password }, connectionTimeout: 15_000, socketTimeout: 30_000 }),
          from: `"${s.display_name.replace(/"/g, "")}" <${s.email_address}>`, org: s.display_name, logo: o?.logo ?? null,
        } : null);
      }
      const sender = transports.get(key);
      if (!sender) throw new Error("No sending mailbox chosen yet. Choose one in Mail accounts.");
      if (e.kind === "password_reset") e.payload = { ...e.payload, ...(await resetLink(e.to_address)) };
      const msg = render(e, sender.org, sender.logo);
      const ics = calendarFileFor(e.kind, e.payload);
      await sender.t.sendMail({ from: sender.from, to: e.to_address, subject: msg.subject, text: msg.text, html: msg.html,
        ...(ics ? { icalEvent: { method: ics.method, filename: ics.filename, content: ics.content } } : {}) });
      await sql`select app.record_email_result(${e.id}, true)`;
      sent++;
    } catch (err) {
      const message = (err as Error).message?.includes("Invalid login") || (err as { code?: string }).code === "EAUTH"
        ? "The mail server rejected the sending mailbox's password. Update it in Mail accounts."
        : `Could not send: ${(err as Error).message}`;
      await sql`select app.record_email_result(${e.id}, false, ${message})`;
    }
  }
  for (const v of transports.values()) v?.t.close();
  return { claimed: emails.length, sent };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await authorised(req))) return new Response("Forbidden", { status: 403 });
  return Response.json(await run());
});
