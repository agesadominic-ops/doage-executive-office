import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let ceo: Session, exco: Session, staff: Session, other: Session, outsider: Session;
let org: string, plan: string, board: string, excoGoal: string, kpi: string;
let excoMs: string, staffMs: string;

const YEAR = 2026;

beforeAll(async () => {
  pool = connect();
  ceo = await createUser(pool, "StratCeo");
  exco = await createUser(pool, "StratExco");
  staff = await createUser(pool, "StratStaff");
  other = await createUser(pool, "StratOther");
  outsider = await createUser(pool, "StratOutsider");
  org = await createOrg(pool, ceo, "strategy-org");
  excoMs = await addMember(pool, org, exco, "member");
  staffMs = await addMember(pool, org, staff, "member");
  await addMember(pool, org, other, "member");
  await createOrg(pool, outsider, "strategy-elsewhere");
});

afterAll(async () => {
  await pool.end();
});

describe("annual strategy", () => {
  it("lets leaders set the plan and each owner cascade goals to the people below", async () => {
    plan = await asUser(pool, ceo, async (c) => (await c.query(
      "insert into public.strategy_plans (org_id, year, title, created_by) values ($1, $2, 'Grow DOAGE', $3) returning id", [org, YEAR, ceo.userId])).rows[0].id);
    board = await asUser(pool, ceo, async (c) => (await c.query(
      "insert into public.strategy_objectives (org_id, plan_id, level, title, created_by) values ($1, $2, 'board', 'Double revenue', $3) returning id",
      [org, plan, ceo.userId])).rows[0].id);
    excoGoal = await asUser(pool, ceo, async (c) => (await c.query(
      "insert into public.strategy_objectives (org_id, plan_id, parent_id, level, title, owner_membership_id, created_by) values ($1, $2, $3, 'exco', 'Grow Prova sales', $4, $5) returning id",
      [org, plan, board, excoMs, ceo.userId])).rows[0].id);
    // The exco owner cascades a goal to a member of staff.
    await asUser(pool, exco, (c) => c.query(
      "insert into public.strategy_objectives (org_id, plan_id, parent_id, level, title, owner_membership_id, created_by) values ($1, $2, $3, 'individual', 'Close 20 shops', $4, $5)",
      [org, plan, excoGoal, staffMs, exco.userId]));
    // Staff cannot add a top-level goal or change the board goal.
    await expect(probe(pool, staff, (c) => c.query(
      "insert into public.strategy_objectives (org_id, plan_id, level, title, created_by) values ($1, $2, 'board', 'Mine', $3)", [org, plan, staff.userId]))).rejects.toThrow(/row-level security/);
    const upd = await probe(pool, staff, (c) => c.query("update public.strategy_objectives set title = 'x' where id = $1", [board]));
    expect(upd.rowCount).toBe(0);
    // Everyone in the organisation sees the plan; nobody outside does.
    for (const [s, n] of [[other, 3], [staff, 3], [outsider, 0]] as const) {
      const r = await probe(pool, s, (c) => c.query("select count(*)::int n from public.strategy_objectives where plan_id = $1", [plan]));
      expect(r.rows[0].n).toBe(n);
    }
  });

  it("rolls daily figures up into months and the year so far", async () => {
    kpi = await asUser(pool, exco, async (c) => (await c.query(
      "insert into public.strategy_kpis (org_id, plan_id, objective_id, name, unit, aggregation, annual_target, owner_membership_id, created_by) values ($1, $2, $3, 'Prova sales', 'currency', 'sum', 1200, $4, $5) returning id",
      [org, plan, excoGoal, staffMs, exco.userId])).rows[0].id);
    // Status cannot be typed in.
    await expect(probe(pool, exco, (c) => c.query("update public.strategy_kpis set status = 'on_track' where id = $1", [kpi]))).rejects.toThrow(/permission denied/);
    // The owner enters daily figures; someone unrelated cannot.
    for (const [d, v] of [["2026-01-05", 40], ["2026-01-20", 60], ["2026-02-10", 50], ["2026-03-03", 30]] as const) {
      await asUser(pool, staff, (c) => c.query("insert into public.strategy_kpi_entries (org_id, kpi_id, entry_date, value, entered_by) values ($1, $2, $3, $4, $5)",
        [org, kpi, d, v, staff.userId]));
    }
    await expect(probe(pool, other, (c) => c.query("insert into public.strategy_kpi_entries (org_id, kpi_id, entry_date, value, entered_by) values ($1, $2, '2026-01-01', 1, $3)",
      [org, kpi, other.userId]))).rejects.toThrow(/row-level security/);

    const months = await probe(pool, other, (c) => c.query("select month, target::float, actual::float, entries from public.strategy_kpi_months($1) where month <= 4 order by month", [plan]));
    expect(months.rows).toEqual([
      { month: 1, target: 100, actual: 100, entries: 2 },
      { month: 2, target: 100, actual: 50, entries: 1 },
      { month: 3, target: 100, actual: 30, entries: 1 },
      { month: 4, target: 100, actual: null, entries: 0 },
    ]);
    // At the end of March: 180 of 300 = 60%, behind target.
    const p = await probe(pool, other, (c) => c.query("select ytd_target::float, ytd_actual::float, ratio::float, status from public.strategy_kpi_progress($1, '2026-03-31')", [plan]));
    expect(p.rows).toEqual([{ ytd_target: 300, ytd_actual: 180, ratio: 0.6, status: "off_track" }]);
    // At the end of January it was on track.
    const jan = await probe(pool, other, (c) => c.query("select status from public.strategy_kpi_progress($1, '2026-01-31')", [plan]));
    expect(jan.rows[0].status).toBe("on_track");
  });

  it("handles less-is-better figures and levels", async () => {
    const costs = await asUser(pool, ceo, async (c) => (await c.query(
      "insert into public.strategy_kpis (org_id, plan_id, objective_id, name, direction, aggregation, baseline, annual_target, created_by) values ($1, $2, $3, 'Complaints a month', 'down', 'average', 0, 10, $4) returning id",
      [org, plan, board, ceo.userId])).rows[0].id);
    const heads = await asUser(pool, ceo, async (c) => (await c.query(
      "insert into public.strategy_kpis (org_id, plan_id, objective_id, name, aggregation, baseline, annual_target, created_by) values ($1, $2, $3, 'Shops', 'last', 0, 120, $4) returning id",
      [org, plan, board, ceo.userId])).rows[0].id);
    await asUser(pool, ceo, (c) => c.query(
      "insert into public.strategy_kpi_entries (org_id, kpi_id, entry_date, value, entered_by) values ($1, $2, '2026-01-10', 8, $4), ($1, $2, '2026-02-10', 12, $4), ($1, $3, '2026-01-15', 5, $4), ($1, $3, '2026-02-20', 19, $4)",
      [org, costs, heads, ceo.userId]));
    const r = await probe(pool, ceo, (c) => c.query("select kpi_id, ytd_target::float, ytd_actual::float, status from public.strategy_kpi_progress($1, '2026-02-28')", [plan]));
    const by = Object.fromEntries(r.rows.map((x) => [x.kpi_id, x]));
    // Average complaints 10 against a ceiling of 10: on track.
    expect(by[costs]).toMatchObject({ ytd_target: 10, ytd_actual: 10, status: "on_track" });
    // 19 shops against 20 planned by February: 95%.
    expect(by[heads]).toMatchObject({ ytd_target: 20, ytd_actual: 19, status: "on_track" });
  });

  it("warns the owners when a KPI falls behind, once", async () => {
    await pool.query("update public.strategy_kpis set status = 'on_track' where id = $1", [kpi]);
    const changed = (await pool.query("select app.strategy_check('2026-03-31') as n")).rows[0].n;
    expect(changed).toBeGreaterThanOrEqual(1);
    const status = (await pool.query("select status from public.strategy_kpis where id = $1", [kpi])).rows[0].status;
    expect(status).toBe("off_track");
    const notes = await pool.query("select user_id, title from public.notifications where org_id = $1 and kind = 'strategy' and title = 'Behind target: Prova sales'", [org]);
    expect(notes.rows.map((n) => n.user_id).sort()).toEqual([ceo.userId, exco.userId, staff.userId].sort());
    await pool.query("select app.strategy_check('2026-03-31')");
    const again = await pool.query("select count(*)::int n from public.notifications where org_id = $1 and title = 'Behind target: Prova sales'", [org]);
    expect(again.rows[0].n).toBe(3);
  });

  it("reminds owners early in the month to enter last month's figure", async () => {
    await pool.query("select app.strategy_check('2026-05-02')");
    const r = await pool.query("select user_id from public.notifications where org_id = $1 and title = 'Add last month''s figure: Prova sales'", [org]);
    expect(r.rows.map((x) => x.user_id)).toEqual([staff.userId]);
  });

  it("alerts straight away when a new figure changes a KPI's status", async () => {
    const leads = await asUser(pool, exco, async (c) => (await c.query(
      "insert into public.strategy_kpis (org_id, plan_id, objective_id, name, aggregation, annual_target, owner_membership_id, created_by) values ($1, $2, $3, 'Daily leads', 'sum', 1200, $4, $5) returning id",
      [org, plan, excoGoal, staffMs, exco.userId])).rows[0].id);
    await asUser(pool, staff, (c) => c.query(
      "insert into public.strategy_kpi_entries (org_id, kpi_id, entry_date, value, entered_by) values ($1, $2, '2026-01-15', 0, $3)", [org, leads, staff.userId]));
    expect((await pool.query("select status from public.strategy_kpis where id = $1", [leads])).rows[0].status).toBe("off_track");
    const notes = await pool.query("select user_id from public.notifications where org_id = $1 and title = 'Behind target: Daily leads'", [org]);
    expect(notes.rows.map((n) => n.user_id).sort()).toEqual([ceo.userId, exco.userId, staff.userId].sort());
  });
});
