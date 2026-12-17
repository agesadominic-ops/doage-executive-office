// Supabase Edge Function: reads each connected calendar (private iCal address, or Google / Microsoft sign-in) and
// stores busy periods only. It also creates and cancels invitations sent through a host's Google or Outlook calendar.
// Woken every 15 minutes by pg_cron (app.request_calendar_sync), when someone adds a calendar and when an invite waits.
import postgres from "npm:postgres@3.4.7";
import ICAL from "npm:ical.js@2.2.1";
import { extractBusy } from "./busy.ts";
import { cancelEvent, createEvent, type Provider, ProviderError, type PushJob, readBusy, refreshAccess } from "./providers.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });
const MAX_BYTES = 8 * 1024 * 1024;
const DAYS_BACK = 1;
const DAYS_AHEAD = 180;

type Source = { id: string; provider: "ical" | Provider; secret: string | null; timezone: string };

async function authorised(req: Request) {
  const token = req.headers.get("x-sync-token") ?? "";
  if (!token) return false;
  const [row] = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'mail_sync_token'`;
  return Boolean(row) && row.decrypted_secret === token;
}

function blockedHost(url: URL) {
  const h = url.hostname.toLowerCase();
  return url.protocol !== "https:" || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^[0-9.]+$/.test(h) || h.includes(":");
}

async function fetchIcs(raw: string): Promise<string> {
  let url = new URL(raw);
  for (let hop = 0; hop < 4; hop++) {
    if (blockedHost(url)) throw new Error("That address is not allowed.");
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "DOAGE-Executive-Office-Calendar/1.0", Accept: "text/calendar, */*" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, url);
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      throw new Error(`The calendar refused the address (HTTP ${res.status}). It may have been reset: copy the private address again.`);
    }
    if (!res.ok) throw new Error(`The calendar could not be read (HTTP ${res.status}).`);
    const len = Number(res.headers.get("content-length") ?? 0);
    if (len > MAX_BYTES) throw new Error("The calendar is too large to read (over 8 MB).");
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error("The calendar is too large to read (over 8 MB).");
    if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) throw new Error("That address did not return a calendar. Use the private address in iCal format.");
    return text;
  }
  throw new Error("The calendar address redirected too many times.");
}

function errorText(err: unknown, fallback: string) {
  if ((err as Error).name === "TimeoutError") return "The calendar took too long to answer.";
  return ((err as Error).message || fallback).slice(0, 500);
}

// Access tokens fetched in this run, by calendar. Rotated refresh tokens are saved straight away.
const access = new Map<string, string>();
async function accessFor(feedId: string, provider: Provider, refresh: string) {
  const known = access.get(feedId);
  if (known) return known;
  const t = await refreshAccess(provider, refresh);
  if (t.refresh) await sql`select app.update_calendar_token(${feedId}, ${t.refresh})`;
  access.set(feedId, t.access);
  return t.access;
}

async function readCalendars() {
  const sources = await sql<Source[]>`select * from app.calendar_sources_due(20)`;
  const from = new Date(Date.now() - DAYS_BACK * 86_400_000);
  const to = new Date(Date.now() + DAYS_AHEAD * 86_400_000);
  let ok = 0;
  for (const f of sources) {
    try {
      if (!f.secret) throw new Error("The calendar's access is missing. Remove the calendar and add it again.");
      const busy = f.provider === "ical"
        ? extractBusy(ICAL, await fetchIcs(f.secret), from, to, f.timezone)
        : await readBusy(f.provider, await accessFor(f.id, f.provider, f.secret), from, to, f.timezone);
      await sql`select app.record_calendar_sync(${f.id}, ${sql.json(busy)}, null)`;
      ok++;
    } catch (err) {
      await sql`select app.record_calendar_sync(${f.id}, null, ${errorText(err, "The calendar could not be read.")})`;
    }
  }
  return { calendars: sources.length, read: ok };
}

async function sendInvites() {
  const [{ v }] = await sql`select app.meeting_pushes_due(10) as v`;
  const jobs = (v ?? []) as PushJob[];
  let ok = 0;
  for (const job of jobs) {
    try {
      if (!job.provider || !job.token || !job.feed_id) throw new ProviderError("The calendar used for this invite was removed.");
      const token = await accessFor(job.feed_id, job.provider, job.token);
      if (job.action === "create") {
        const made = await createEvent(job.provider, token, job);
        await sql`select app.record_meeting_push(${job.id}, true, ${made.eventId}, ${made.link}, null)`;
      } else {
        if (job.event_id) await cancelEvent(job.provider, token, job.event_id);
        await sql`select app.record_meeting_push(${job.id}, true, null, null, null)`;
      }
      ok++;
    } catch (err) {
      await sql`select app.record_meeting_push(${job.id}, false, null, null, ${errorText(err, "The calendar did not accept the meeting.")})`;
    }
  }
  return { invites: jobs.length, sent: ok };
}

async function run() {
  // Invitations first: someone is waiting on them.
  const invites = await sendInvites();
  return { ...invites, ...(await readCalendars()) };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await authorised(req))) return new Response("Forbidden", { status: 403 });
  return Response.json(await run());
});
