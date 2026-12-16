// Calendar files (.ics) attached to booking emails, so the meeting lands in the guest's and the host's calendar.

export type CalendarFile = { method: "PUBLISH" | "CANCEL"; content: string; filename: string };

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const text = (v: unknown) => String(v ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Folds lines longer than 75 octets, as RFC 5545 asks. */
function fold(line: string) {
  const out: string[] = [];
  let rest = line;
  while (new TextEncoder().encode(rest).length > 75) {
    let cut = 75;
    while (new TextEncoder().encode(rest.slice(0, cut)).length > 75) cut--;
    out.push(rest.slice(0, cut));
    rest = " " + rest.slice(cut);
  }
  out.push(rest);
  return out.join("\r\n");
}

export function bookingIcs(p: Record<string, unknown>, cancel: boolean, forHost: boolean, now = new Date()): CalendarFile {
  const method = cancel ? "CANCEL" : "PUBLISH";
  const other = forHost ? `${p.guest_name}` : `${p.host_name}`;
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DOAGE Holdings//DOAGE Executive Office//EN", "CALSCALE:GREGORIAN", `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${p.booking_id}@doage-executive-office`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(new Date(String(p.starts_at)))}`,
    `DTEND:${stamp(new Date(String(p.ends_at)))}`,
    `SEQUENCE:${cancel ? 1 : 0}`,
    `STATUS:${cancel ? "CANCELLED" : "CONFIRMED"}`,
    `SUMMARY:${text(`${p.meeting} with ${other}`)}`,
    p.location ? `LOCATION:${text(p.location)}` : "",
    forHost && p.guest_note ? `DESCRIPTION:${text(`Note from ${p.guest_name} (${p.guest_email}): ${p.guest_note}`)}` : forHost ? `DESCRIPTION:${text(`Guest: ${p.guest_name} (${p.guest_email})`)}` : "",
    "TRANSP:OPAQUE",
    "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean);
  return { method, content: lines.map(fold).join("\r\n") + "\r\n", filename: cancel ? "cancelled.ics" : "meeting.ics" };
}

/** Which booking emails carry a calendar file. */
export function calendarFileFor(kind: string, p: Record<string, unknown>): CalendarFile | null {
  switch (kind) {
    case "booking_confirmed": return bookingIcs(p, false, false);
    case "booking_cancelled": return bookingIcs(p, true, false);
    case "booking_request_host": return p.status === "confirmed" ? bookingIcs(p, false, true) : null;
    case "booking_cancelled_host": return bookingIcs(p, true, true);
    case "booking_calendar_host": return bookingIcs(p, p.action === "cancelled", true);
    default: return null;
  }
}
