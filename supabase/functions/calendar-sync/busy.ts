// Turns an iCalendar (.ics) feed into busy periods. The ical.js module is passed in so this file runs
// both in the Edge Function (Deno, npm:ical.js) and in the Node tests.
// Only start and end times leave this function: event titles, places and attendees are never kept.

export type Busy = { start: string; end: string; allDay: boolean };

// deno-lint-ignore no-explicit-any
type IcalModule = any;

const MAX_OCCURRENCES_PER_EVENT = 2000;

/** Wall-clock time in a time zone to a UTC Date. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, timeZone: string): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = (at: number) => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(at));
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - at;
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}

// deno-lint-ignore no-explicit-any
function toUtc(t: any, defaultZone: string): Date {
  if (t.isDate) return zonedToUtc(t.year, t.month, t.day, 0, 0, 0, defaultZone);
  const zone = t.zone?.tzid;
  if (!zone || zone === "floating") return zonedToUtc(t.year, t.month, t.day, t.hour, t.minute, t.second, defaultZone);
  return t.toJSDate();
}

export function extractBusy(ICAL: IcalModule, ics: string, from: Date, to: Date, defaultZone = "Africa/Nairobi"): Busy[] {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const tz of root.getAllSubcomponents("vtimezone")) {
    try { ICAL.TimezoneService.register(tz); } catch { /* a broken zone falls back to its UTC conversion */ }
  }
  const events = root.getAllSubcomponents("vevent");
  // Moved or edited single occurrences (RECURRENCE-ID) belong to their series.
  // deno-lint-ignore no-explicit-any
  const masters = new Map<string, any>();
  // deno-lint-ignore no-explicit-any
  const exceptions: any[] = [];
  for (const v of events) {
    const e = new ICAL.Event(v);
    if (e.isRecurrenceException()) exceptions.push(e);
    else masters.set(e.uid ?? Math.random().toString(), e);
  }
  for (const ex of exceptions) masters.get(ex.uid)?.relateException(ex);

  // deno-lint-ignore no-explicit-any
  const free = (comp: any) => String(comp.getFirstPropertyValue("transp") ?? "").toUpperCase() === "TRANSPARENT"
    || String(comp.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED";

  const out: Busy[] = [];
  // deno-lint-ignore no-explicit-any
  const add = (start: any, end: any, comp: any) => {
    if (free(comp)) return;
    const s = toUtc(start, defaultZone);
    let e = end ? toUtc(end, defaultZone) : new Date(s.getTime() + (start.isDate ? 86_400_000 : 0));
    if (e <= s) e = new Date(s.getTime() + (start.isDate ? 86_400_000 : 60_000));
    if (e <= from || s >= to) return;
    out.push({ start: s.toISOString(), end: e.toISOString(), allDay: Boolean(start.isDate) });
  };

  for (const e of masters.values()) {
    if (!e.isRecurring()) {
      add(e.startDate, e.endDate, e.component);
      continue;
    }
    const it = e.iterator();
    let n = 0;
    for (let next = it.next(); next && n < MAX_OCCURRENCES_PER_EVENT; next = it.next(), n++) {
      const d = e.getOccurrenceDetails(next);
      if (toUtc(d.startDate, defaultZone) >= to) break;
      add(d.startDate, d.endDate, d.item.component);
    }
  }
  out.sort((a, b) => a.start.localeCompare(b.start));
  return out;
}
