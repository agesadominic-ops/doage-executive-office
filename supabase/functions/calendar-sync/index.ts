// Supabase Edge Function: reads each connected calendar's private iCal address and stores busy periods only.
// Woken every 15 minutes by pg_cron (app.request_calendar_sync) and when someone adds a calendar.
import postgres from "npm:postgres@3.4.7";
import ICAL from "npm:ical.js@2.2.1";
import { extractBusy } from "./busy.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });
const MAX_BYTES = 8 * 1024 * 1024;
const DAYS_BACK = 1;
const DAYS_AHEAD = 180;

type Feed = { id: string; url: string; timezone: string };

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

async function run() {
  const feeds = await sql<Feed[]>`select * from app.calendar_feeds_due(20)`;
  const from = new Date(Date.now() - DAYS_BACK * 86_400_000);
  const to = new Date(Date.now() + DAYS_AHEAD * 86_400_000);
  let ok = 0;
  for (const f of feeds) {
    try {
      if (!f.url) throw new Error("The private address is missing. Remove the calendar and add it again.");
      const busy = extractBusy(ICAL, await fetchIcs(f.url), from, to, f.timezone);
      await sql`select app.record_calendar_sync(${f.id}, ${sql.json(busy)}, null)`;
      ok++;
    } catch (err) {
      const message = (err as Error).name === "TimeoutError" ? "The calendar took too long to answer." : (err as Error).message || "The calendar could not be read.";
      await sql`select app.record_calendar_sync(${f.id}, null, ${message.slice(0, 500)})`;
    }
  }
  return { feeds: feeds.length, synced: ok };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await authorised(req))) return new Response("Forbidden", { status: 403 });
  return Response.json(await run());
});
