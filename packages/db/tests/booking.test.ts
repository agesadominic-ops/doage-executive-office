import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, colleague: Session, outsider: Session;
let org: string, page: string, intro: string, quick: string;

/** Runs a query as an anonymous visitor (the public booking page). */
async function asAnon<T>(fn: (c: pg.PoolClient) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims', '{\"role\":\"anon\"}', true)");
    await c.query("set local role anon");
    const r = await fn(c);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

async function slots(type: string, days = 14) {
  const r = await asAnon((c) => c.query("select starts_at from public.booking_slots($1, current_date, $2)", [type, days]));
  return r.rows.map((x) => (x.starts_at as Date).toISOString());
}

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "BookOwner");
  colleague = await createUser(pool, "BookColleague");
  outsider = await createUser(pool, "BookOutsider");
  org = await createOrg(pool, owner, "book-org");
  await addMember(pool, org, colleague, "admin");
  await createOrg(pool, outsider, "book-other");
  const ms = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
  await asUser(pool, owner, async (c) => {
    page = (await c.query("insert into public.booking_pages (org_id, owner_membership_id, slug, title) values ($1, $2, 'dominic-test', 'Meet Dominic') returning id", [org, ms])).rows[0].id;
    intro = (await c.query("insert into public.meeting_types (org_id, page_id, name, duration_min, buffer_after_min, min_notice_hours) values ($1, $2, 'Intro call', 30, 15, 0) returning id", [org, page])).rows[0].id;
    quick = (await c.query("insert into public.meeting_types (org_id, page_id, name, duration_min, buffer_after_min, min_notice_hours, requires_approval, max_per_day) values ($1, $2, 'Quick chat', 15, 0, 0, false, 1) returning id", [org, page])).rows[0].id;
    for (let d = 1; d <= 7; d++) {
      await c.query("insert into public.availability_rules (org_id, page_id, weekday, start_time, end_time) values ($1, $2, $3, '09:00', '11:00')", [org, page, d]);
    }
  });
});

afterAll(async () => {
  await pool.end();
});

describe("executive booking", () => {
  it("shows a public page and open slots inside the availability window", async () => {
    const r = await asAnon((c) => c.query("select public.booking_page_public('Dominic-Test') as p"));
    expect(r.rows[0].p.title).toBe("Meet Dominic");
    expect(r.rows[0].p.types.map((t: { name: string }) => t.name).sort()).toEqual(["Intro call", "Quick chat"]);
    const s = await slots(intro);
    expect(s.length).toBeGreaterThan(0);
    // 09:00 to 11:00 Nairobi is 06:00 to 08:00 UTC; a 30-minute call starts by 07:30 UTC.
    for (const iso of s) {
      const hm = iso.slice(11, 16);
      expect(hm >= "06:00" && hm <= "07:30").toBe(true);
    }
  });

  it("gives anonymous visitors no table access", async () => {
    await expect(asAnon((c) => c.query("select * from public.bookings"))).rejects.toThrow(/permission denied/);
    await expect(asAnon((c) => c.query("select * from public.booking_pages"))).rejects.toThrow(/permission denied/);
  });

  it("books a slot, hides it and its buffer from later guests, and refuses a double booking", async () => {
    const [first] = await slots(intro);
    const r = await asAnon((c) => c.query("select public.book_meeting($1, $2, 'Jane Guest', 'Jane@Example.com', 'About NCBA') as b", [intro, first]));
    expect(r.rows[0].b.status).toBe("pending");
    expect(r.rows[0].b.token).toMatch(/^[0-9a-f]{64}$/);
    const after = await slots(intro);
    expect(after).not.toContain(first);
    // The 15-minute buffer after the 30-minute call also blocks the next 30 minutes' starts.
    const next = new Date(new Date(first!).getTime() + 30 * 60000).toISOString();
    expect(after).not.toContain(next);
    await expect(asAnon((c) => c.query("select public.book_meeting($1, $2, 'Other', 'o@example.com')", [intro, first])))
      .rejects.toThrow(/no longer available/);
    // Even bypassing the slot check, the database refuses an overlapping hold.
    const row = (await pool.query("select * from public.bookings where id = $1", [r.rows[0].b.id])).rows[0];
    await expect(pool.query(
      `insert into public.bookings (org_id, page_id, host_membership_id, meeting_name, guest_name, guest_email, starts_at, ends_at, hold, status, manage_token_hash)
       values ($1, $2, $3, 'x', 'Racer', 'r@example.com', $4, $5, $6, 'pending', 'h')`,
      [row.org_id, row.page_id, row.host_membership_id, row.starts_at, row.ends_at, row.hold])).rejects.toThrow(/bookings_no_double_booking/);
  });

  it("lets the guest see and cancel with the token, and nobody else", async () => {
    const [slot] = await slots(intro);
    const b = (await asAnon((c) => c.query("select public.book_meeting($1, $2, 'Tom Guest', 'tom@example.com') as b", [intro, slot]))).rows[0].b;
    const wrong = await asAnon((c) => c.query("select public.booking_by_token($1, 'nope') as x", [b.id]));
    expect(wrong.rows[0].x).toBeNull();
    const right = await asAnon((c) => c.query("select public.booking_by_token($1, $2) as x", [b.id, b.token]));
    expect(right.rows[0].x.meeting).toBe("Intro call");
    expect((await asAnon((c) => c.query("select public.cancel_booking_by_token($1, 'nope') as ok", [b.id]))).rows[0].ok).toBe(false);
    expect((await asAnon((c) => c.query("select public.cancel_booking_by_token($1, $2) as ok", [b.id, b.token]))).rows[0].ok).toBe(true);
    expect(await slots(intro)).toContain(slot);
  });

  it("confirms instantly when no approval is needed and respects the daily limit", async () => {
    const before = await slots(quick);
    const b = (await asAnon((c) => c.query("select public.book_meeting($1, $2, 'Ann', 'ann@example.com') as b", [quick, before[0]]))).rows[0].b;
    expect(b.status).toBe("confirmed");
    // One quick chat per day: nothing else is offered on that day (Nairobi is UTC+3, so the UTC date matches the morning window).
    const day = before[0]!.slice(0, 10);
    expect((await slots(quick)).filter((x) => x.startsWith(day))).toEqual([]);
    expect((await slots(quick)).length).toBeGreaterThan(0);
  });

  it("limits each guest to three open requests on a page", async () => {
    const open = await slots(intro);
    for (let i = 0; i < 3; i++) {
      const s = await slots(intro);
      await asAnon((c) => c.query("select public.book_meeting($1, $2, 'Spam', 'spam@example.com')", [intro, s[0]]));
    }
    expect(open.length).toBeGreaterThan(3);
    const s = await slots(intro);
    await expect(asAnon((c) => c.query("select public.book_meeting($1, $2, 'Spam', 'SPAM@example.com')", [intro, s[0]])))
      .rejects.toThrow(/three open requests/);
  });

  it("lets the host decide requests, only in allowed steps, and hides everything from outsiders", async () => {
    const id = (await pool.query("select id from public.bookings where guest_email = 'jane@example.com'")).rows[0].id;
    await asUser(pool, owner, (c) => c.query("update public.bookings set status = 'confirmed' where id = $1", [id]));
    const row = (await pool.query("select status, decided_by from public.bookings where id = $1", [id])).rows[0];
    expect(row).toEqual({ status: "confirmed", decided_by: owner.userId });
    await expect(probe(pool, owner, (c) => c.query("update public.bookings set status = 'pending' where id = $1", [id]))).rejects.toThrow(/cannot become/);
    await expect(probe(pool, owner, (c) => c.query("update public.bookings set guest_email = 'x@y.z' where id = $1", [id]))).rejects.toThrow(/permission denied/);
    const outsiderSees = await probe(pool, outsider, (c) => c.query("select count(*)::int n from public.bookings"));
    expect(outsiderSees.rows[0].n).toBe(0);
    // An admin who doesn't own a personal page can't manage it either.
    const colleagueSees = await probe(pool, colleague, (c) => c.query("select count(*)::int n from public.booking_pages"));
    expect(colleagueSees.rows[0].n).toBe(0);
  });

  it("blocks busy times and refuses unknown time zones and bad slugs", async () => {
    const [first] = await slots(intro);
    await asUser(pool, owner, (c) => c.query("insert into public.booking_blocks (org_id, page_id, starts_at, ends_at) values ($1, $2, $3, $3::timestamptz + interval '1 hour')", [org, page, first]));
    expect(await slots(intro)).not.toContain(first);
    await expect(probe(pool, owner, (c) => c.query("update public.booking_pages set timezone = 'Mars/Olympus' where id = $1", [page]))).rejects.toThrow(/Unknown time zone/);
    const ms = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
    await expect(probe(pool, owner, (c) => c.query("insert into public.booking_pages (org_id, owner_membership_id, slug, title) values ($1, $2, 'Bad Slug!', 'x y')", [org, ms])))
      .rejects.toThrow(/check constraint/);
  });
});
