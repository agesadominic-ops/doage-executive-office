import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, grantFeature, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, member: Session, assistant: Session, outsider: Session;
let org: string, biz: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "AgOwner");
  member = await createUser(pool, "AgMember");
  assistant = await createUser(pool, "AgAssistant");
  outsider = await createUser(pool, "AgOutsider");
  org = await createOrg(pool, owner, "agents-org");
  biz = await createBusiness(pool, owner, org, "agents-biz");
  const m = await addMember(pool, org, member, "member");
  await pool.query("insert into public.business_members (org_id, business_id, membership_id) values ($1, $2, $3)", [org, biz, m]);
  await addMember(pool, org, assistant, "assistant");
  await createOrg(pool, outsider, "agents-elsewhere");
  for (const s of [member, assistant]) await grantFeature(pool, org, s, "agents");
});

afterAll(async () => {
  await pool.end();
});

async function ask(s: Session, agent: string, business: string | null) {
  return asUser(pool, s, async (c) =>
    (await c.query("insert into public.agent_tasks (org_id, business_id, agent_key, title, brief, requested_by) values ($1, $2, $3, 'Cash runway', 'How many months of runway does Prova have?', $4) returning id",
      [org, business, agent, s.userId])).rows[0].id as string);
}

describe("AI management team", () => {
  it("gives every organisation its 14 agents", async () => {
    const r = await probe(pool, member, (c) => c.query("select count(*)::int n from public.agents where org_id = $1", [org]));
    expect(r.rows[0].n).toBe(14);
  });

  it("lets people with agenda rights give tasks, and hides private ones from others", async () => {
    const privateTask = await ask(owner, "finance", null);
    const bizTask = await ask(member, "sales", biz);
    await expect(probe(pool, assistant, (c) => c.query("insert into public.agent_tasks (org_id, agent_key, title, brief, requested_by) values ($1, 'finance', 'x x', 'y y', $2)", [org, assistant.userId]))).rejects.toThrow();
    for (const [s, task, n] of [[member, privateTask, 0], [owner, bizTask, 1], [member, bizTask, 1], [assistant, bizTask, 0], [outsider, privateTask, 0]] as const) {
      const r = await probe(pool, s, (c) => c.query("select count(*)::int n from public.agent_tasks where id = $1", [task]));
      expect(r.rows[0].n).toBe(n);
    }
  });

  it("does not let people write results for an agent", async () => {
    const id = await ask(owner, "finance", null);
    await expect(probe(pool, owner, (c) => c.query("update public.agent_tasks set result = 'made up' where id = $1", [id]))).rejects.toThrow(/permission denied/);
    await expect(probe(pool, owner, (c) => c.query("update public.agent_tasks set status = 'done' where id = $1", [id]))).rejects.toThrow();
    await expect(probe(pool, owner, (c) => c.query("select app.record_agent_work($1, '{}')", [id]))).rejects.toThrow(/permission denied/);
  });

  it("lets agents hand work to each other, and waits for it before the lead agent finishes", async () => {
    const id = await ask(owner, "chief_of_staff", biz);
    await pool.query("select app.record_agent_work($1, $2)", [id, JSON.stringify({
      status: "waiting", messages: [{ to: "finance", body: "Need the runway figure first." }],
      subtasks: [{ agent: "finance", title: "Runway", brief: "Work out the runway from the financials." }],
    })]);
    let queue = (await pool.query("select app.agent_tasks_to_work(500) q")).rows[0].q as Array<{ task_id: string; agent: string; parent_task_id: string | null }>;
    expect(queue.some((q) => q.task_id === id)).toBe(false);
    const child = queue.find((q) => q.parent_task_id === id)!;
    expect(child.agent).toBe("finance");
    await pool.query("select app.record_agent_work($1, $2)", [child.task_id, JSON.stringify({ status: "done", result: "About 7 months." })]);
    queue = (await pool.query("select app.agent_tasks_to_work(500) q")).rows[0].q;
    const lead = queue.find((q) => q.task_id === id) as unknown as { subtasks: Array<{ result: string }> };
    expect(lead.subtasks[0]!.result).toBe("About 7 months.");
    await pool.query("select app.record_agent_work($1, $2)", [id, JSON.stringify({ status: "done", result: "Runway about 7 months.", recommendations: [{ title: "Cut burn" }] })]);
    const r = await pool.query("select status, completed_at from public.agent_tasks where id = $1", [id]);
    expect(r.rows[0].status).toBe("done");
    expect(r.rows[0].completed_at).not.toBeNull();
    // The member who can see the business sees the subtask and the agents' messages too.
    const seen = await probe(pool, member, (c) => c.query("select (select count(*)::int from public.agent_tasks where parent_task_id = $1) t, (select count(*)::int from public.agent_messages where task_id = $1) m", [id]));
    expect(seen.rows[0]).toEqual({ t: 1, m: 1 });
  });

  it("sends a finished task back to the agent when a person follows up", async () => {
    const id = await ask(owner, "strategy", null);
    await pool.query("select app.record_agent_work($1, '{\"status\": \"done\", \"result\": \"Enter Uganda first.\"}')", [id]);
    await asUser(pool, owner, (c) => c.query("insert into public.agent_messages (org_id, task_id, from_user, body) values ($1, $2, $3, 'Why not Tanzania?')", [org, id, owner.userId]));
    expect((await pool.query("select status from public.agent_tasks where id = $1", [id])).rows[0].status).toBe("queued");
  });
});
