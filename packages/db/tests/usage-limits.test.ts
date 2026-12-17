import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let admin: Session, owner: Session, staff: Session;
let org: string, ownerM: string;

beforeAll(async () => {
  pool = connect();
  admin = await createUser(pool, "LimitAdmin");
  owner = await createUser(pool, "LimitOwner");
  staff = await createUser(pool, "LimitStaff");
  await createOrg(pool, admin, "limit-home");
  await pool.query("insert into public.platform_admins (user_id) values ($1)", [admin.userId]);
  org = await createOrg(pool, owner, "limit-org");
  ownerM = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
});

afterAll(async () => {
  await pool.end();
});

const setLimits = (seats: number | null, storage: number | null, reviews: number | null) =>
  asUser(pool, admin, (c) => c.query("select public.admin_set_limits($1, $2, $3, $4)", [org, seats, storage, reviews]));

const raise = (title: string) => asUser(pool, owner, (c) => c.query(
  "insert into public.decisions (org_id, raised_by, title, question, status) values ($1, $2, $3, 'What should we do here?', 'in_review')", [org, ownerM, title]));

describe("usage limits", () => {
  it("lets only the platform administrator set limits", async () => {
    await expect(asUser(pool, owner, (c) => c.query("select public.admin_set_limits($1, 1, 1, 1)", [org]))).rejects.toThrow(/Only an administrator/);
    await expect(probe(pool, owner, (c) => c.query("select * from public.admin_usage()"))).rejects.toThrow(/Only an administrator/);
  });

  it("stops new people once the company is full, counting open invitations", async () => {
    await setLimits(2, null, null);
    await addMember(pool, org, staff, "member");
    await expect(asUser(pool, owner, (c) => c.query("select public.create_invitation($1, 'extra@example.test', 'member')", [org])))
      .rejects.toThrow(/limit of 2 people/);
    await setLimits(3, null, null);
    await asUser(pool, owner, (c) => c.query("select public.create_invitation($1, 'extra@example.test', 'member')", [org]));
    const use = await probe(pool, owner, (c) => c.query("select public.my_usage($1) u", [org]));
    expect(use.rows[0].u.usage.seats).toBe(3);
    expect(use.rows[0].u.limits.seats).toBe(3);
  });

  it("caps AI reviews each month", async () => {
    await setLimits(null, null, 1);
    await raise("First matter");
    await expect(raise("Second matter")).rejects.toThrow(/limit of 1 AI reviews/);
    const all = await probe(pool, admin, (c) => c.query("select limits, usage from public.admin_usage() where org_id = $1", [org]));
    expect(all.rows[0].usage.reviews_month).toBe(1);
    expect(all.rows[0].limits).toEqual({ reviews_month: 1 });
  });

  it("only company admins see their usage", async () => {
    const r = await probe(pool, staff, (c) => c.query("select public.my_usage($1) u", [org]));
    expect(r.rows[0].u).toBeNull();
  });
});
