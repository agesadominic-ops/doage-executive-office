import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, staff: Session, quiet: Session;
let org: string, ownerM: string, staffM: string;

/** A fixed-offset zone in which it is now `hour` o'clock. */
function zoneAt(hour: number) {
  let offset = hour - new Date().getUTCHours();
  if (offset > 14) offset -= 24;
  if (offset < -12) offset += 24;
  return offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}

const queued = async (kind: string, membership: string) =>
  (await pool.query("select payload from public.outbound_emails where kind = $1 and related_id = $2", [kind, membership])).rows;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "BriefOwner");
  staff = await createUser(pool, "BriefStaff");
  quiet = await createUser(pool, "BriefQuiet");
  org = await createOrg(pool, owner, "briefing-org");
  ownerM = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
  staffM = await addMember(pool, org, staff, "member");
  await addMember(pool, org, quiet, "member");
  await asUser(pool, owner, (c) => c.query(
    "insert into public.action_items (org_id, title, owner_membership_id, due_date, created_by) values ($1, 'File the VAT return', $2, current_date - 2, $3)",
    [org, staffM, owner.userId]));
});

afterAll(async () => {
  await pool.end();
});

describe("morning briefing", () => {
  it("lists overdue tasks and leaves out people with nothing on", async () => {
    const b = (await pool.query("select app.daily_briefing($1) b", [staffM])).rows[0].b;
    expect(b.tasks).toHaveLength(1);
    expect(b.tasks[0].overdue).toBe(true);
    const quietM = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, quiet.userId])).rows[0].id;
    expect((await pool.query("select app.daily_briefing($1) b", [quietM])).rows[0].b).toBeNull();
  });

  it("queues it once at 7 AM local time, and not for people who turned it off", async () => {
    await pool.query("update public.profiles set timezone = $1 where id = any($2)", [zoneAt(7), [staff.userId, owner.userId]]);
    await pool.query("select app.queue_briefings()");
    await pool.query("select app.queue_briefings()");
    expect(await queued("daily_briefing", staffM)).toHaveLength(1);

    await pool.query("update public.profiles set timezone = $1 where id = $2", [zoneAt(9), staff.userId]);
    await pool.query("delete from public.outbound_emails where kind = 'daily_briefing' and related_id = $1", [staffM]);
    await pool.query("select app.queue_briefings()");
    expect(await queued("daily_briefing", staffM)).toHaveLength(0);

    await pool.query("update public.profiles set timezone = $1, briefing_daily = false where id = $2", [zoneAt(7), staff.userId]);
    await pool.query("select app.queue_briefings()");
    expect(await queued("daily_briefing", staffM)).toHaveLength(0);
  });

  it("lets people see only their own briefing, and switch it off themselves", async () => {
    await pool.query("update public.profiles set briefing_daily = true where id = $1", [staff.userId]);
    const mine = await probe(pool, staff, (c) => c.query("select public.my_briefing($1) b", [org]));
    expect(mine.rows[0].b.tasks[0].title).toBe("File the VAT return");
    await asUser(pool, staff, (c) => c.query("update public.profiles set briefing_daily = false where id = $1", [staff.userId]));
    expect((await pool.query("select briefing_daily from public.profiles where id = $1", [staff.userId])).rows[0].briefing_daily).toBe(false);
    await expect(probe(pool, staff, (c) => c.query("select app.daily_briefing($1)", [staffM]))).rejects.toThrow(/permission denied/);
  });
});

describe("Friday team report", () => {
  it("goes to owners only, with each person's tasks and what is slipping", async () => {
    const r = (await pool.query("select app.weekly_report($1, 'Africa/Nairobi') r", [org])).rows[0].r;
    expect(r.slipping[0].title).toBe("File the VAT return");
    const s = r.people.find((p: { name: string }) => p.name === "BriefStaff");
    expect(s.overdue).toBe(1);
    expect(await pool.query("select app.membership_has_permission($1, 'members.manage') a", [staffM]).then((x) => x.rows[0].a)).toBe(false);
    expect(await pool.query("select app.membership_has_permission($1, 'members.manage') a", [ownerM]).then((x) => x.rows[0].a)).toBe(true);
  });
});
