import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, member: Session;
let org: string, ownerMembership: string, typeId: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "CalOwner");
  member = await createUser(pool, "CalMember");
  org = await createOrg(pool, owner, "calendar-org");
  await addMember(pool, org, member, "member");
  ownerMembership = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
  const page = (await pool.query(
    "insert into public.booking_pages (org_id, owner_membership_id, slug, title, timezone, active) values ($1, $2, 'cal-owner', 'Meet me', 'Africa/Nairobi', true) returning id",
    [org, ownerMembership],
  )).rows[0].id;
  typeId = (await pool.query(
    "insert into public.meeting_types (org_id, page_id, name, duration_min, buffer_after_min, min_notice_hours, max_days_ahead, active) values ($1, $2, 'Intro', 30, 0, 0, 60, true) returning id",
    [org, page],
  )).rows[0].id;
  // Open every day, 08:00 to 18:00.
  for (let d = 1; d <= 7; d++) {
    await pool.query("insert into public.availability_rules (org_id, page_id, weekday, start_time, end_time) values ($1, $2, $3, '08:00', '18:00')", [org, page, d]);
  }
});

afterAll(async () => {
  await pool.end();
});

async function addFeed(s: Session, url: string) {
  return asUser(pool, s, async (c) => (await c.query("select public.add_calendar_feed($1, 'Work', $2) as id", [org, url])).rows[0].id as string);
}

describe("calendar sync", () => {
  it("keeps the private address in the vault and shows only the host, to its owner", async () => {
    const id = await addFeed(owner, "webcal://calendar.google.com/calendar/ical/abc%40group/private-123/basic.ics");
    const row = (await pool.query("select host, secret_id from public.calendar_feeds where id = $1", [id])).rows[0];
    expect(row.host).toBe("calendar.google.com");
    const secret = (await pool.query("select decrypted_secret from vault.decrypted_secrets where id = $1", [row.secret_id])).rows[0];
    expect(secret.decrypted_secret).toMatch(/^https:\/\/calendar\.google\.com\//);
    const mine = await probe(pool, owner, (c) => c.query("select label, host from public.calendar_feeds where id = $1", [id]));
    expect(mine.rows).toEqual([{ label: "Work", host: "calendar.google.com" }]);
    await expect(probe(pool, owner, (c) => c.query("select secret_id from public.calendar_feeds"))).rejects.toThrow(/permission denied/);
    const theirs = await probe(pool, member, (c) => c.query("select count(*)::int n from public.calendar_feeds where id = $1", [id]));
    expect(theirs.rows[0].n).toBe(0);
    await expect(probe(pool, member, (c) => c.query("select public.remove_calendar_feed($1)", [id]))).rejects.toThrow(/Not found/);
  });

  it("refuses addresses that are not online calendars", async () => {
    await expect(addFeed(owner, "http://example.com/cal.ics")).rejects.toThrow(/private address/);
    await expect(addFeed(owner, "https://127.0.0.1/cal.ics")).rejects.toThrow(/does not look like/);
    await expect(addFeed(owner, "https://localhost/cal.ics")).rejects.toThrow(/does not look like/);
  });

  it("stops booking pages offering times that clash with the calendar, buffers included", async () => {
    const id = await addFeed(owner, "https://outlook.office365.com/owa/calendar/x/reachcalendar.ics");
    const day = (await pool.query("select (current_date + 3)::text d")).rows[0].d as string;
    const slots = async () => (await pool.query(
      "select to_char(starts_at at time zone 'Africa/Nairobi', 'HH24:MI') t from public.booking_slots($1, $2::date, 1)", [typeId, day])).rows.map((r) => r.t);
    expect(await slots()).toContain("10:00");
    await pool.query("select app.record_calendar_sync($1, $2)", [id, JSON.stringify([
      { start: `${day}T10:00:00+03:00`, end: `${day}T11:00:00+03:00`, allDay: false },
    ])]);
    const after = await slots();
    expect(after).not.toContain("09:45");
    expect(after).not.toContain("10:30");
    expect(after).toContain("09:30");
    expect(after).toContain("11:00");
    // With ten minutes' buffer after each meeting, 09:30 (ending 10:00, free until 10:10) no longer fits.
    await pool.query("update public.meeting_types set buffer_after_min = 10 where id = $1", [typeId]);
    expect(await slots()).not.toContain("09:30");
    await pool.query("update public.meeting_types set buffer_after_min = 0 where id = $1", [typeId]);
    await expect(pool.query("select public.book_meeting($1, $2::timestamptz, 'Guest', 'guest@example.com')", [typeId, `${day}T10:00:00+03:00`]))
      .rejects.toThrow(/no longer available/);

    // A failed read keeps the last good copy.
    await pool.query("select app.record_calendar_sync($1, null, 'The calendar could not be reached (HTTP 404).')", [id]);
    expect(await slots()).not.toContain("10:00");
    const feed = (await pool.query("select last_error, busy_count from public.calendar_feeds where id = $1", [id])).rows[0];
    expect(feed).toEqual({ last_error: "The calendar could not be reached (HTTP 404).", busy_count: 1 });

    // Removing the calendar frees the time and deletes its secret.
    const secret = (await pool.query("select secret_id from public.calendar_feeds where id = $1", [id])).rows[0].secret_id;
    await asUser(pool, owner, (c) => c.query("select public.remove_calendar_feed($1)", [id]));
    expect(await slots()).toContain("10:00");
    expect((await pool.query("select count(*)::int n from vault.secrets where id = $1", [secret])).rows[0].n).toBe(0);
  });

  it("emails the host a calendar update when they confirm a booking themselves", async () => {
    const day = (await pool.query("select (current_date + 5)::text d")).rows[0].d as string;
    await pool.query("update public.meeting_types set requires_approval = true where id = $1", [typeId]);
    const b = (await pool.query("select public.book_meeting($1, $2::timestamptz, 'Guest Two', 'guest2@example.com') as r", [typeId, `${day}T15:00:00+03:00`])).rows[0].r;
    await asUser(pool, owner, (c) => c.query("update public.bookings set status = 'confirmed' where id = $1", [b.id]));
    const kinds = (await pool.query("select kind, payload ->> 'action' as action from public.outbound_emails where related_id = $1 order by created_at", [b.id])).rows;
    expect(kinds).toEqual([
      { kind: "booking_received", action: null },
      { kind: "booking_request_host", action: null },
      { kind: "booking_confirmed", action: null },
      { kind: "booking_calendar_host", action: "confirmed" },
    ]);
  });
});

describe("schedule a meeting with anyone", () => {
  const schedule = (s: Session, start: string, guests: unknown) => asUser(pool, s, async (c) =>
    (await c.query("select public.schedule_meeting($1, 'Pilot follow-up', $2::timestamptz, 45, $3, 'Zoom', 'Agree next steps') as id", [org, start, JSON.stringify(guests)])).rows[0].id as string);

  it("invites each person by email, copies the host, and blocks the time on booking pages", async () => {
    const day = (await pool.query("select (current_date + 4)::text d")).rows[0].d as string;
    const id = await schedule(owner, `${day}T12:00:00+03:00`, [
      { name: "Wanjiru", email: "Wanjiru@Example.com" }, { email: "wanjiru@example.com" }, { name: "Peter", email: "peter@example.org" },
    ]);
    const mails = (await pool.query("select kind, to_address, payload ->> 'guest_name' g from public.outbound_emails where related_id = $1 order by kind, to_address", [id])).rows;
    expect(mails).toEqual([
      { kind: "meeting_invite", to_address: "peter@example.org", g: "Peter" },
      { kind: "meeting_invite", to_address: "wanjiru@example.com", g: "Wanjiru" },
      { kind: "meeting_invite_host", to_address: expect.stringContaining("@"), g: null },
    ]);
    const slots = (await pool.query(
      "select to_char(starts_at at time zone 'Africa/Nairobi', 'HH24:MI') t from public.booking_slots($1, $2::date, 1)", [typeId, day])).rows.map((r) => r.t);
    expect(slots).not.toContain("12:15");
    expect(slots).toContain("13:00");

    await expect(probe(pool, member, (c) => c.query("select public.cancel_scheduled_meeting($1)", [id]))).rejects.toThrow(/Not found/);
    await asUser(pool, owner, (c) => c.query("select public.cancel_scheduled_meeting($1)", [id]));
    const cancelled = (await pool.query("select count(*)::int n from public.outbound_emails where related_id = $1 and kind = 'meeting_invite_cancelled'", [id])).rows[0].n;
    expect(cancelled).toBe(2);
    const audit = (await pool.query("select action from public.audit_events where target_id = $1 order by created_at", [id])).rows.map((r) => r.action);
    expect(audit).toEqual(["meeting.scheduled", "meeting.cancelled"]);
  });

  it("checks the people, the time and who may schedule", async () => {
    const later = new Date(Date.now() + 86_400_000).toISOString();
    await expect(schedule(owner, later, [{ email: "not-an-email" }])).rejects.toThrow(/Check the email address/);
    await expect(schedule(owner, later, [])).rejects.toThrow(/between 1 and 20/);
    await expect(schedule(owner, "2020-01-01T10:00:00Z", [{ email: "a@b.co" }])).rejects.toThrow(/has not passed/);
    const viewer = await createUser(pool, "CalViewer");
    await addMember(pool, org, viewer, "viewer");
    await expect(schedule(viewer, later, [{ email: "a@b.co" }])).rejects.toThrow(/permission/);
  });
});
