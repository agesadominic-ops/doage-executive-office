import { describe, expect, it } from "vitest";
import ICAL from "ical.js";
import { bookingIcs, calendarFileFor } from "../../../supabase/functions/mail-send/ics";

const p = {
  booking_id: "0193-abc", meeting: "Intro call", host_name: "Dominic Kavugwi", guest_name: "Wanjiru, NCBA", guest_email: "w@example.com",
  guest_note: "About the pilot; bring figures", starts_at: "2026-12-18T07:00:00Z", ends_at: "2026-12-18T07:30:00Z", location: "Westlands office",
};

describe("booking calendar files", () => {
  it("builds a valid event that calendars can read", () => {
    const f = bookingIcs(p, false, true, new Date("2026-12-16T10:00:00Z"));
    expect(f.method).toBe("PUBLISH");
    const ev = new ICAL.Event(new ICAL.Component(ICAL.parse(f.content)).getFirstSubcomponent("vevent"));
    expect(ev.uid).toBe("0193-abc@doage-executive-office");
    expect(ev.summary).toBe("Intro call with Wanjiru, NCBA");
    expect(ev.startDate.toJSDate().toISOString()).toBe("2026-12-18T07:00:00.000Z");
    expect(ev.description).toContain("bring figures");
    expect(f.content.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });

  it("sends a cancellation with the same id, and only for the right emails", () => {
    const c = calendarFileFor("booking_cancelled", p)!;
    expect(c.method).toBe("CANCEL");
    expect(c.content).toContain("UID:0193-abc@doage-executive-office");
    expect(c.content).toContain("STATUS:CANCELLED");
    expect(calendarFileFor("booking_request_host", { ...p, status: "pending" })).toBeNull();
    expect(calendarFileFor("booking_request_host", { ...p, status: "confirmed" })?.method).toBe("PUBLISH");
    expect(calendarFileFor("booking_calendar_host", { ...p, action: "cancelled" })?.method).toBe("CANCEL");
    expect(calendarFileFor("booking_received", p)).toBeNull();
  });
});

describe("meeting invitations", () => {
  const inv = {
    invite_id: "0194-inv", title: "Pilot follow-up", starts_at: "2026-12-20T09:00:00Z", ends_at: "2026-12-20T09:45:00Z",
    host_name: "Dominic Kavugwi", host_email: "dkavugwi@doage.co.ke", agenda: "Agree next steps",
    guests: [{ name: "Wanjiru", email: "wanjiru@example.com" }, { email: "peter@example.org" }],
  };
  it("sends guests a real invitation with organiser and attendees", async () => {
    const { inviteIcs, calendarFileFor } = await import("../../../supabase/functions/mail-send/ics");
    const f = calendarFileFor("meeting_invite", inv)!;
    expect(f.method).toBe("REQUEST");
    const comp = new ICAL.Component(ICAL.parse(f.content)).getFirstSubcomponent("vevent")!;
    expect(String(comp.getFirstPropertyValue("organizer"))).toBe("mailto:dkavugwi@doage.co.ke");
    expect(comp.getAllProperties("attendee").map((a) => String(a.getFirstValue()))).toEqual(["mailto:wanjiru@example.com", "mailto:peter@example.org"]);
    expect(inviteIcs(inv, false, true).method).toBe("PUBLISH");
    expect(calendarFileFor("meeting_invite_cancelled", inv)?.content).toContain("STATUS:CANCELLED");
  });
});
