import { describe, expect, it } from "vitest";
import { googleBusy, microsoftBusy, zonedMidnight } from "../../../supabase/functions/calendar-sync/providers";

describe("Google and Outlook busy times", () => {
  it("keeps busy Google events and skips free, cancelled and declined ones", () => {
    const busy = googleBusy([
      { start: { dateTime: "2026-12-18T10:00:00+03:00" }, end: { dateTime: "2026-12-18T11:00:00+03:00" } },
      { transparency: "transparent", start: { dateTime: "2026-12-18T12:00:00+03:00" }, end: { dateTime: "2026-12-18T13:00:00+03:00" } },
      { status: "cancelled", start: { dateTime: "2026-12-18T14:00:00+03:00" }, end: { dateTime: "2026-12-18T15:00:00+03:00" } },
      { attendees: [{ self: true, responseStatus: "declined" }], start: { dateTime: "2026-12-18T16:00:00+03:00" }, end: { dateTime: "2026-12-18T17:00:00+03:00" } },
      { start: { date: "2026-12-25" }, end: { date: "2026-12-26" } },
    ], "Africa/Nairobi");
    expect(busy).toEqual([
      { start: "2026-12-18T07:00:00.000Z", end: "2026-12-18T08:00:00.000Z", allDay: false },
      { start: "2026-12-24T21:00:00.000Z", end: "2026-12-25T21:00:00.000Z", allDay: true },
    ]);
  });

  it("reads Outlook times as UTC and skips free and declined events", () => {
    const busy = microsoftBusy([
      { showAs: "busy", start: { dateTime: "2026-12-18T07:00:00.0000000" }, end: { dateTime: "2026-12-18T07:30:00.0000000" } },
      { showAs: "free", start: { dateTime: "2026-12-18T08:00:00.0000000" }, end: { dateTime: "2026-12-18T09:00:00.0000000" } },
      { showAs: "busy", responseStatus: { response: "declined" }, start: { dateTime: "2026-12-18T10:00:00.0000000" }, end: { dateTime: "2026-12-18T11:00:00.0000000" } },
      { isCancelled: true, start: { dateTime: "2026-12-18T12:00:00.0000000" }, end: { dateTime: "2026-12-18T13:00:00.0000000" } },
      { showAs: "oof", isAllDay: true, start: { dateTime: "2026-12-25T00:00:00.0000000" }, end: { dateTime: "2026-12-26T00:00:00.0000000" } },
    ], "Africa/Nairobi");
    expect(busy).toEqual([
      { start: "2026-12-18T07:00:00.000Z", end: "2026-12-18T07:30:00.000Z", allDay: false },
      { start: "2026-12-24T21:00:00.000Z", end: "2026-12-25T21:00:00.000Z", allDay: true },
    ]);
  });

  it("finds midnight in a time zone with daylight saving", () => {
    expect(zonedMidnight("2026-07-01", "Europe/London")).toBe("2026-06-30T23:00:00.000Z");
    expect(zonedMidnight("2026-12-01", "Europe/London")).toBe("2026-12-01T00:00:00.000Z");
  });
});
