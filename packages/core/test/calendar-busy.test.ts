import { describe, expect, it } from "vitest";
import ICAL from "ical.js";
import { extractBusy, zonedToUtc } from "../../../supabase/functions/calendar-sync/busy";

const NAIROBI_TZ = `BEGIN:VTIMEZONE
TZID:Africa/Nairobi
BEGIN:STANDARD
TZOFFSETFROM:+0300
TZOFFSETTO:+0300
TZNAME:EAT
DTSTART:19700101T000000
END:STANDARD
END:VTIMEZONE`;

const ics = (events: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n${NAIROBI_TZ}\r\n${events}\r\nEND:VCALENDAR\r\n`;
const from = new Date("2026-12-01T00:00:00Z");
const to = new Date("2027-01-31T00:00:00Z");

describe("calendar busy times", () => {
  it("converts wall-clock time in a zone to UTC", () => {
    expect(zonedToUtc(2026, 12, 17, 9, 0, 0, "Africa/Nairobi").toISOString()).toBe("2026-12-17T06:00:00.000Z");
    expect(zonedToUtc(2026, 7, 1, 9, 0, 0, "Europe/London").toISOString()).toBe("2026-07-01T08:00:00.000Z");
  });

  it("reads timed events with a zone, UTC events and all-day events, and keeps no titles", () => {
    const busy = extractBusy(ICAL, ics([
      "BEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Board meeting\r\nDTSTART;TZID=Africa/Nairobi:20261217T090000\r\nDTEND;TZID=Africa/Nairobi:20261217T103000\r\nEND:VEVENT",
      "BEGIN:VEVENT\r\nUID:b\r\nDTSTART:20261218T120000Z\r\nDTEND:20261218T130000Z\r\nEND:VEVENT",
      "BEGIN:VEVENT\r\nUID:c\r\nDTSTART;VALUE=DATE:20261225\r\nDTEND;VALUE=DATE:20261226\r\nEND:VEVENT",
    ].join("\r\n")), from, to);
    expect(busy).toEqual([
      { start: "2026-12-17T06:00:00.000Z", end: "2026-12-17T07:30:00.000Z", allDay: false },
      { start: "2026-12-18T12:00:00.000Z", end: "2026-12-18T13:00:00.000Z", allDay: false },
      { start: "2026-12-24T21:00:00.000Z", end: "2026-12-25T21:00:00.000Z", allDay: true },
    ]);
    expect(JSON.stringify(busy)).not.toContain("Board");
  });

  it("expands weekly repeats, skips cancelled and free events, and follows a moved occurrence", () => {
    const busy = extractBusy(ICAL, ics([
      "BEGIN:VEVENT\r\nUID:weekly\r\nDTSTART;TZID=Africa/Nairobi:20261201T080000\r\nDTEND;TZID=Africa/Nairobi:20261201T090000\r\nRRULE:FREQ=WEEKLY;COUNT=4\r\nEXDATE;TZID=Africa/Nairobi:20261215T080000\r\nEND:VEVENT",
      "BEGIN:VEVENT\r\nUID:weekly\r\nRECURRENCE-ID;TZID=Africa/Nairobi:20261208T080000\r\nDTSTART;TZID=Africa/Nairobi:20261208T140000\r\nDTEND;TZID=Africa/Nairobi:20261208T150000\r\nEND:VEVENT",
      "BEGIN:VEVENT\r\nUID:free\r\nTRANSP:TRANSPARENT\r\nDTSTART:20261210T100000Z\r\nDTEND:20261210T110000Z\r\nEND:VEVENT",
      "BEGIN:VEVENT\r\nUID:gone\r\nSTATUS:CANCELLED\r\nDTSTART:20261211T100000Z\r\nDTEND:20261211T110000Z\r\nEND:VEVENT",
    ].join("\r\n")), from, to);
    expect(busy.map((b) => b.start)).toEqual(["2026-12-01T05:00:00.000Z", "2026-12-08T11:00:00.000Z", "2026-12-22T05:00:00.000Z"]);
  });

  it("only returns what overlaps the window", () => {
    const busy = extractBusy(ICAL, ics("BEGIN:VEVENT\r\nUID:old\r\nDTSTART:20250101T100000Z\r\nDTEND:20250101T110000Z\r\nEND:VEVENT"), from, to);
    expect(busy).toEqual([]);
  });
});
