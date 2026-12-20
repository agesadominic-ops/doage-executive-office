import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, gcoo: Session, staff: Session, outsider: Session;
let org: string, plan: string, growth: string, people: string, gcooMs: string;
let master: string, cascade: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "SdocOwner");
  gcoo = await createUser(pool, "SdocGcoo");
  staff = await createUser(pool, "SdocStaff");
  outsider = await createUser(pool, "SdocOutsider");
  org = await createOrg(pool, owner, "strategy-docs-org");
  gcooMs = await addMember(pool, org, gcoo, "member");
  await addMember(pool, org, staff, "member");
  await createOrg(pool, outsider, "strategy-docs-elsewhere");
  plan = await asUser(pool, owner, async (c) => (await c.query(
    "insert into public.strategy_plans (org_id, year, title, created_by) values ($1, 2027, 'Group 2027', $2) returning id", [org, owner.userId])).rows[0].id);
});

afterAll(async () => {
  await pool.end();
});

const insertDoc = (s: Session, kind: string, title: string, ms: string | null = null) => (c: pg.PoolClient) => c.query(
  `insert into public.strategy_documents (org_id, plan_id, membership_id, kind, title, role_title, content_text)
   values ($1, $2, coalesce($5::uuid, app.current_membership($1)), $3, $4, 'GCOO', 'Our strategy text') returning id`,
  [org, plan, kind, title, ms]);

describe("strategy documents", () => {
  it("lets only strategy managers upload the group strategy, and anyone in the organisation upload their own", async () => {
    master = await asUser(pool, owner, async (c) => (await insertDoc(owner, "master", "Group strategy 2027")(c)).rows[0].id);
    await expect(probe(pool, gcoo, insertDoc(gcoo, "master", "Mine"))).rejects.toThrow(/row-level security/);
    cascade = await asUser(pool, gcoo, async (c) => (await insertDoc(gcoo, "cascade", "GCOO strategy")(c)).rows[0].id);
    // Uploading in someone else's name is refused, and so is an organisation you are not in.
    await expect(probe(pool, staff, insertDoc(staff, "cascade", "Fake", gcooMs))).rejects.toThrow(/row-level security/);
    await expect(probe(pool, outsider, insertDoc(outsider, "cascade", "Out"))).rejects.toThrow();
    // Staff see neither; the owner sees both; the GCOO sees their own.
    const seen = async (s: Session) => (await probe(pool, s, (c) => c.query("select title from public.strategy_documents where plan_id = $1 order by title", [plan]))).rows.map((r) => r.title);
    expect(await seen(staff)).toEqual([]);
    expect(await seen(gcoo)).toEqual(["GCOO strategy"]);
    expect(await seen(owner)).toEqual(["GCOO strategy", "Group strategy 2027"]);
  });

  it("turns the group strategy into goals once the owner confirms the draft", async () => {
    const waiting = (await pool.query("select app.strategy_documents_to_draft() as j")).rows[0].j;
    expect(waiting.map((w: { title: string }) => w.title)).toEqual(["Group strategy 2027", "GCOO strategy"]);
    await expect(pool.query("select app.record_strategy_draft($1, $2)", [master, { objectives: [{ title: "x", level: "board" }] }])).rejects.toThrow(/title/);
    await pool.query("select app.record_strategy_draft($1, $2)", [master, {
      summary: "Grow revenue and build the team.",
      objectives: [
        { title: "Double group revenue", level: "board", kpis: [{ name: "Group revenue", unit: "currency", currency: "KES", annual_target: 100000000 }] },
        { title: "Build a strong team", level: "board" },
        { title: "Hire five leaders", level: "ceo", parent_index: 1, kpis: [{ name: "Leaders hired", annual_target: 5, aggregation: "sum" }] },
      ],
    }]);
    // Nothing is in the plan until confirmed; the GCOO cannot confirm the owner's document.
    expect((await pool.query("select count(*)::int n from public.strategy_objectives where plan_id = $1", [plan])).rows[0].n).toBe(0);
    await expect(probe(pool, gcoo, (c) => c.query("select public.confirm_strategy_draft($1)", [master]))).rejects.toThrow(/not found/);
    const n = await asUser(pool, owner, async (c) => (await c.query("select public.confirm_strategy_draft($1) n", [master])).rows[0].n);
    expect(n).toBe(3);
    const goals = (await pool.query("select id, title, level, parent_id from public.strategy_objectives where plan_id = $1 order by position", [plan])).rows;
    growth = goals.find((g) => g.title === "Double group revenue").id;
    people = goals.find((g) => g.title === "Build a strong team").id;
    expect(goals.find((g) => g.title === "Hire five leaders").parent_id).toBe(people);
    const kpi = (await pool.query("select unit, currency, annual_target::float from public.strategy_kpis where objective_id = $1", [growth])).rows;
    expect(kpi).toEqual([{ unit: "currency", currency: "KES", annual_target: 100000000 }]);
    expect((await pool.query("select status, cardinality(created_objectives) n from public.strategy_documents where id = $1", [master])).rows[0]).toEqual({ status: "confirmed", n: 3 });
  });

  it("links a leader's strategy under the group goals and lets them confirm it", async () => {
    // A leader's goal must link to a group goal or be marked as not aligned.
    await expect(pool.query("select app.record_strategy_draft($1, $2)", [cascade, { objectives: [{ title: "Open Durban office", level: "exco", alignment: "aligned" }] }]))
      .rejects.toThrow(/link to a group goal/);
    await pool.query("select app.record_strategy_draft($1, $2)", [cascade, {
      summary: "Mostly mirrors the group strategy; nothing on the team goal.", score: 72, gaps: ["Build a strong team has no supporting goal"],
      objectives: [
        { title: "Grow operations revenue 40%", level: "board", parent_objective_id: growth, alignment: "aligned", kpis: [{ name: "Ops revenue", annual_target: 4000 }] },
        { title: "Cut delivery time", level: "department", parent_index: 0, alignment: "aligned" },
        { title: "Buy a yacht", level: "exco", alignment: "not_aligned", alignment_note: "No group goal supports this." },
      ],
    }]);
    const doc = (await pool.query("select status, alignment_score, review_note from public.strategy_documents where id = $1", [cascade])).rows[0];
    expect(doc).toMatchObject({ status: "drafted", alignment_score: 72 });
    // The owner is told, and so is the GCOO.
    const alerts = (await pool.query("select user_id, title from public.notifications where kind = 'strategy' and org_id = $1 order by created_at", [org])).rows;
    expect(alerts.some((a) => a.user_id === owner.userId && /GCOO's strategy has been read: 72% aligned/.test(a.title))).toBe(true);
    expect(alerts.some((a) => a.user_id === gcoo.userId && /draft is ready/.test(a.title))).toBe(true);
    // The goal that supports nothing must be left out.
    await expect(probe(pool, gcoo, (c) => c.query("select public.confirm_strategy_draft($1)", [cascade]))).rejects.toThrow(/does not support any group goal/);
    const n = await asUser(pool, gcoo, async (c) => (await c.query("select public.confirm_strategy_draft($1, '{2}') n", [cascade])).rows[0].n);
    expect(n).toBe(2);
    const mine = (await pool.query("select title, level, parent_id, owner_membership_id from public.strategy_objectives where plan_id = $1 and owner_membership_id = $2 order by position", [plan, gcooMs])).rows;
    expect(mine.map((g) => [g.title, g.level])).toEqual([["Grow operations revenue 40%", "exco"], ["Cut delivery time", "department"]]);
    expect(mine[0].parent_id).toBe(growth);
    // Confirming twice does nothing more.
    await expect(probe(pool, gcoo, (c) => c.query("select public.confirm_strategy_draft($1)", [cascade]))).rejects.toThrow(/no draft/);
  });

  it("keeps leaders out once the owner locks the targets", async () => {
    const doc = await asUser(pool, gcoo, async (c) => (await insertDoc(gcoo, "cascade", "GCOO addendum")(c)).rows[0].id);
    await pool.query("select app.record_strategy_draft($1, $2)", [doc, { score: 90, objectives: [{ title: "Hire two ops leads", level: "exco", parent_objective_id: people, alignment: "aligned" }] }]);
    await asUser(pool, owner, (c) => c.query("select public.set_plan_lock($1, true)", [plan]));
    await expect(probe(pool, gcoo, (c) => c.query("select public.confirm_strategy_draft($1)", [doc]))).rejects.toThrow(/locked/);
    // The owner can still confirm it, and the goals belong to the GCOO.
    await asUser(pool, owner, (c) => c.query("select public.confirm_strategy_draft($1)", [doc]));
    expect((await pool.query("select owner_membership_id from public.strategy_objectives where title = 'Hire two ops leads'")).rows[0].owner_membership_id).toBe(gcooMs);
    await asUser(pool, owner, (c) => c.query("select public.set_plan_lock($1, false)", [plan]));
  });

  it("can ask for a fresh draft, or record that a file could not be read", async () => {
    const doc = await asUser(pool, gcoo, async (c) => (await insertDoc(gcoo, "cascade", "Scanned copy")(c)).rows[0].id);
    await pool.query("select app.record_strategy_failure($1, 'The PDF is a scan with no text.')", [doc]);
    expect((await pool.query("select status from public.strategy_documents where id = $1", [doc])).rows[0].status).toBe("failed");
    await expect(probe(pool, staff, (c) => c.query("select public.redo_strategy_draft($1)", [doc]))).rejects.toThrow(/not found/);
    await asUser(pool, gcoo, (c) => c.query("select public.redo_strategy_draft($1)", [doc]));
    expect((await pool.query("select status from public.strategy_documents where id = $1", [doc])).rows[0].status).toBe("waiting");
    // The review functions are not open to people.
    await expect(probe(pool, owner, (c) => c.query("select app.record_strategy_draft($1, '{}')", [doc]))).rejects.toThrow(/permission denied/);
  });
});
