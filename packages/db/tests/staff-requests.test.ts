import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, staff: Session, other: Session, boss: Session;
let org: string, staffM: string, otherM: string, ownerM: string, bossM: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "ReqOwner");
  staff = await createUser(pool, "ReqStaff");
  other = await createUser(pool, "ReqOther");
  org = await createOrg(pool, owner, "requests-org");
  staffM = await addMember(pool, org, staff, "member");
  otherM = await addMember(pool, org, other, "member");
  boss = await createUser(pool, "ReqBoss");
  bossM = await addMember(pool, org, boss, "admin");
  ownerM = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
});

afterAll(async () => {
  await pool.end();
});

const askLeave = (s: Session, m: string) => asUser(pool, s, async (c) => (await c.query(
  `insert into public.staff_requests (org_id, membership_id, kind, leave_type, starts_on, ends_on, days, note)
   values ($1, $2, 'leave', 'annual', current_date + 7, current_date + 9, 3, 'Family visit') returning id`, [org, m])).rows[0].id as string);

describe("leave and expense requests", () => {
  it("lets staff ask for themselves only, and tells the approvers", async () => {
    const id = await askLeave(staff, staffM);
    await expect(askLeave(staff, otherM)).rejects.toThrow(/row-level security/);
    const alert = await pool.query("select title from public.notifications where user_id = $1 and url = '/requests?view=approve'", [owner.userId]);
    expect(alert.rows[0].title).toBe("ReqStaff asks for 3 days of annual leave from " + alert.rows[0].title.split("from ")[1]);
    const mail = await pool.query("select to_address from public.outbound_emails where kind = 'request_submitted' and related_id = $1", [id]);
    expect(mail.rows.map((r) => r.to_address).sort()).toEqual([owner.email.toLowerCase(), boss.email.toLowerCase()].sort());
  });

  it("shows a request to its owner and to managers, not to colleagues", async () => {
    const id = await askLeave(staff, staffM);
    for (const [s, n] of [[staff, 1], [owner, 1], [other, 0]] as const) {
      const r = await probe(pool, s, (c) => c.query("select count(*)::int n from public.staff_requests where id = $1", [id]));
      expect(r.rows[0].n).toBe(n);
    }
  });

  it("lets only managers decide, never on their own request, and tells the person", async () => {
    const id = await askLeave(staff, staffM);
    await expect(asUser(pool, other, (c) => c.query("select public.decide_staff_request($1, 'approved')", [id]))).rejects.toThrow(/manages the team/);
    await expect(asUser(pool, staff, (c) => c.query("select public.decide_staff_request($1, 'approved')", [id]))).rejects.toThrow(/manages the team/);
    const own = await askLeave(boss, bossM);
    await expect(asUser(pool, boss, (c) => c.query("select public.decide_staff_request($1, 'approved')", [own]))).rejects.toThrow(/Someone else/);
    await asUser(pool, owner, (c) => c.query("select public.decide_staff_request($1, 'approved', 'Enjoy')", [id]));
    const r = await pool.query("select status, decision_note from public.staff_requests where id = $1", [id]);
    expect(r.rows[0]).toEqual({ status: "approved", decision_note: "Enjoy" });
    const mail = await pool.query("select payload->>'status' s from public.outbound_emails where kind = 'request_decided' and related_id = $1", [id]);
    expect(mail.rows).toEqual([{ s: "approved" }]);
    await expect(asUser(pool, owner, (c) => c.query("select public.decide_staff_request($1, 'declined')", [id]))).rejects.toThrow(/already been decided/);
  });

  it("lets people cancel their own pending request, and blocks direct edits", async () => {
    const id = await askLeave(staff, staffM);
    await expect(asUser(pool, other, (c) => c.query("select public.decide_staff_request($1, 'cancelled')", [id]))).rejects.toThrow(/person who asked/);
    await asUser(pool, staff, (c) => c.query("select public.decide_staff_request($1, 'cancelled')", [id]));
    await expect(asUser(pool, staff, (c) => c.query("update public.staff_requests set status = 'approved' where id = $1", [id]))).rejects.toThrow(/permission denied/);
  });

  it("checks that an expense has an amount, currency and date", async () => {
    await expect(asUser(pool, staff, (c) => c.query(
      "insert into public.staff_requests (org_id, membership_id, kind, amount) values ($1, $2, 'expense', 100)", [org, staffM]))).rejects.toThrow(/check constraint/);
    await asUser(pool, staff, (c) => c.query(
      "insert into public.staff_requests (org_id, membership_id, kind, amount, currency, spent_on, category, receipt_path, receipt_size) values ($1, $2, 'expense', 2500, 'KES', current_date, 'Transport', $3, 2048)",
      [org, staffM, `${org}/r1.jpg`]));
    const u = await probe(pool, owner, (c) => c.query("select public.my_usage($1) u", [org]));
    expect(u.rows[0].u.usage.storage_mb).toBe(0);
  });

  it("lets the super admin approve their own request, but not an ordinary owner", async () => {
    const own = await askLeave(owner, ownerM);
    await expect(asUser(pool, owner, (c) => c.query("select public.decide_staff_request($1, 'approved')", [own]))).rejects.toThrow(/Someone else/);
    await pool.query("insert into public.platform_admins (user_id) values ($1)", [owner.userId]);
    await asUser(pool, owner, (c) => c.query("select public.decide_staff_request($1, 'approved')", [own]));
    const r = await pool.query("select status from public.staff_requests where id = $1", [own]);
    expect(r.rows[0].status).toBe("approved");
    const mail = await pool.query("select 1 from public.outbound_emails where kind = 'request_decided' and related_id = $1", [own]);
    expect(mail.rows).toEqual([]);
    await pool.query("delete from public.platform_admins where user_id = $1", [owner.userId]);
  });

  it("alerts the owner after a day and, after 3 days, leaves the decision to the owner only", async () => {
    const id = await askLeave(staff, staffM);
    await pool.query("update public.staff_requests set created_at = now() - interval '25 hours' where id = $1", [id]);
    await pool.query("select app.escalate_staff_requests()");
    let mail = await pool.query("select to_address, payload->>'stage' stage from public.outbound_emails where kind = 'request_submitted' and related_id = $1 and payload ? 'stage'", [id]);
    expect(mail.rows).toEqual([{ to_address: owner.email.toLowerCase(), stage: "reminder" }]);
    // Sent once only.
    await pool.query("select app.escalate_staff_requests()");
    mail = await pool.query("select 1 from public.outbound_emails where kind = 'request_submitted' and related_id = $1 and payload ? 'stage'", [id]);
    expect(mail.rows).toHaveLength(1);

    await pool.query("update public.staff_requests set created_at = now() - interval '73 hours' where id = $1", [id]);
    await pool.query("select app.escalate_staff_requests()");
    const alert = await pool.query("select title from public.notifications where user_id = $1 and title like 'Escalated to you:%'", [owner.userId]);
    expect(alert.rows).toHaveLength(1);
    await expect(asUser(pool, boss, (c) => c.query("select public.decide_staff_request($1, 'approved')", [id]))).rejects.toThrow(/gone to the owner/);
    await asUser(pool, owner, (c) => c.query("select public.decide_staff_request($1, 'approved')", [id]));
  });
});
