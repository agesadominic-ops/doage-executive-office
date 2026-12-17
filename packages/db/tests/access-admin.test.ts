import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let admin: Session, founder: Session, staff: Session, owner: Session;
let adminOrg: string, newOrg: string, ownOrg: string;

beforeAll(async () => {
  pool = connect();
  admin = await createUser(pool, "PlatformAdmin");
  founder = await createUser(pool, "NewFounder");
  staff = await createUser(pool, "AccessStaff");
  owner = await createUser(pool, "AccessOwner");
  adminOrg = await createOrg(pool, admin, "admin-home");
  await pool.query("insert into public.platform_admins (user_id) values ($1)", [admin.userId]);
  ownOrg = await createOrg(pool, owner, "access-org");
  await addMember(pool, ownOrg, staff, "member");
});

afterAll(async () => {
  await pool.end();
});

describe("company approval", () => {
  it("keeps a new sign-up waiting until an administrator approves it", async () => {
    newOrg = await asUser(pool, founder, async (c) => (await c.query("select public.create_organisation('Fresh Co', 'fresh-co') as id")).rows[0].id);
    const status = (await pool.query("select status from public.organisations where id = $1", [newOrg])).rows[0].status;
    expect(status).toBe("pending");
    // The founder can see that it is waiting, but nothing inside it.
    const mine = await probe(pool, founder, (c) => c.query("select status from public.my_organisations()"));
    expect(mine.rows).toEqual([{ status: "pending" }]);
    const biz = await probe(pool, founder, (c) => c.query("select count(*)::int n from public.organisations where id = $1", [newOrg]));
    expect(biz.rows[0].n).toBe(0);
    // The administrator was told.
    const note = await pool.query("select org_id from public.notifications where user_id = $1 and title = 'New sign-up waiting: Fresh Co'", [admin.userId]);
    expect(note.rows).toEqual([{ org_id: adminOrg }]);
  });

  it("lets only an administrator approve, with chosen features", async () => {
    await expect(probe(pool, founder, (c) => c.query("select public.admin_review_organisation($1, 'active')", [newOrg]))).rejects.toThrow(/administrator/);
    await expect(probe(pool, founder, (c) => c.query("select * from public.admin_organisations()"))).rejects.toThrow(/administrator/);
    const list = await probe(pool, admin, (c) => c.query("select org_id, status, owner_email from public.admin_organisations() where org_id = $1", [newOrg]));
    expect(list.rows[0].status).toBe("pending");
    await asUser(pool, admin, (c) => c.query("select public.admin_review_organisation($1, 'active', array['committee'])", [newOrg]));
    const seen = await probe(pool, founder, (c) => c.query("select count(*)::int n from public.organisations where id = $1", [newOrg]));
    expect(seen.rows[0].n).toBe(1);
    const feats = await probe(pool, founder, (c) => c.query("select app.has_feature($1, 'committee') c, app.has_feature($1, 'radar') r", [newOrg]));
    expect(feats.rows[0]).toEqual({ c: true, r: false });
  });
});

describe("access requests", () => {
  it("lets staff ask for a feature and a manager approve it", async () => {
    const before = await probe(pool, staff, (c) => c.query("select app.has_feature($1, 'radar') v", [ownOrg]));
    expect(before.rows[0].v).toBe(false);
    const id = await asUser(pool, staff, async (c) => (await c.query("select public.request_feature($1, 'radar', 'For market research') id", [ownOrg])).rows[0].id);
    await expect(probe(pool, staff, (c) => c.query("select public.decide_feature_request($1, true)", [id]))).rejects.toThrow(/manages the team/);
    const told = await pool.query("select count(*)::int n from public.notifications where user_id = $1 and kind = 'access'", [owner.userId]);
    expect(told.rows[0].n).toBe(1);
    await asUser(pool, owner, (c) => c.query("select public.decide_feature_request($1, true)", [id]));
    const after = await probe(pool, staff, (c) => c.query("select app.has_feature($1, 'radar') v", [ownOrg]));
    expect(after.rows[0].v).toBe(true);
  });
});

describe("locked targets", () => {
  it("stops anyone but the owner changing targets once locked", async () => {
    const exec = await createUser(pool, "AccessExec");
    const execMs = await addMember(pool, ownOrg, exec, "executive");
    const plan = await asUser(pool, owner, async (c) => (await c.query(
      "insert into public.strategy_plans (org_id, year, title, created_by) values ($1, 2026, 'Plan', $2) returning id", [ownOrg, owner.userId])).rows[0].id);
    const goal = await asUser(pool, owner, async (c) => (await c.query(
      "insert into public.strategy_objectives (org_id, plan_id, level, title, owner_membership_id, created_by) values ($1, $2, 'board', 'Grow', $3, $4) returning id",
      [ownOrg, plan, execMs, owner.userId])).rows[0].id);
    const kpi = await asUser(pool, exec, async (c) => (await c.query(
      "insert into public.strategy_kpis (org_id, plan_id, objective_id, name, annual_target, owner_membership_id, created_by) values ($1, $2, $3, 'Sales', 100, $4, $5) returning id",
      [ownOrg, plan, goal, execMs, exec.userId])).rows[0].id);
    await expect(probe(pool, exec, (c) => c.query("select public.set_plan_lock($1, true)", [plan]))).rejects.toThrow(/owner/);
    await asUser(pool, owner, (c) => c.query("select public.set_plan_lock($1, true)", [plan]));
    const blocked = await probe(pool, exec, (c) => c.query("update public.strategy_kpis set annual_target = 50 where id = $1", [kpi]));
    expect(blocked.rowCount).toBe(0);
    await expect(probe(pool, exec, (c) => c.query("update public.strategy_plans set locked_at = null where id = $1", [plan]))).rejects.toThrow(/permission denied/);
    // Figures can still be entered.
    await asUser(pool, exec, (c) => c.query(
      "insert into public.strategy_kpi_entries (org_id, kpi_id, entry_date, value, entered_by) values ($1, $2, '2026-02-01', 5, $3)", [ownOrg, kpi, exec.userId]));
    const ok = await probe(pool, owner, (c) => c.query("update public.strategy_kpis set annual_target = 80 where id = $1", [kpi]));
    expect(ok.rowCount).toBe(1);
  });
});
