/** Helpers shared by the booking pages, kept free of server-only code so they can be tested. */

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/;

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** Common zones for DOAGE's markets first; any valid IANA zone is accepted. */
export const COMMON_TIMEZONES = ["Africa/Nairobi", "Africa/Kampala", "Africa/Dar_es_Salaam", "Africa/Kigali", "Africa/Lagos", "Africa/Johannesburg", "Europe/London", "Europe/Berlin", "America/New_York", "Asia/Dubai"];

export function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function formatTime(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(iso));
}

export function formatDay(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone }).format(new Date(iso));
}

export function formatWhen(iso: string, timeZone: string) {
  return `${formatDay(iso, timeZone)}, ${formatTime(iso, timeZone)}`;
}

/** The short zone name a guest recognises, such as "EAT" or "GMT+3". */
export function zoneLabel(timeZone: string, at = new Date()) {
  const part = new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName");
  return part?.value ?? timeZone;
}

/** Groups start times by their calendar day in the page's time zone, keeping order. */
export function groupByDay(starts: string[], timeZone: string) {
  const days = new Map<string, string[]>();
  for (const s of starts) {
    const key = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(new Date(s));
    if (!days.has(key)) days.set(key, []);
    days.get(key)!.push(s);
  }
  return [...days.entries()].map(([day, times]) => ({ day, times }));
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Minutes a time zone is ahead of UTC at an instant. */
function offsetMinutes(at: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return Math.round((asUtc - at) / 60000);
}

/** Turns a wall-clock time such as "2026-12-20T14:30" in a time zone into an ISO instant, or null if invalid. */
export function localToIso(local: string, timeZone: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m || !isValidTimeZone(timeZone)) return null;
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  let at = guess - offsetMinutes(guess, timeZone) * 60000;
  at = guess - offsetMinutes(at, timeZone) * 60000; // second pass settles daylight-saving edges
  return new Date(at).toISOString();
}
