import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, assistant: Session, other: Session;
let org: string, biz: string, assistantMembership: string, otherMembership: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "DelOwner");
  assistant = await createUser(pool, "DelAssistant");
  other = await createUser(pool, "DelOther");
  org = await createOrg(pool, owner, "delegation-org");
  biz = await createBusiness(pool, owner, org, "delegation-biz");
  assistantMembership = await addMember(pool, org, assistant, "assistant");
  otherMembership = await addMember(pool, org, other, "assistant");
});

afterAll(async () => {
  await pool.end();
});

async function delegate(to: string, business: string | null = biz) {
  return asUser(pool, owner, async (c) =>
    (await c.query("insert into public.action_items (org_id, business_id, title, owner_membership_id, created_by) values ($1, $2, 'Collect the KRA PIN', $3, $4) returning id",
      [org, business, to, owner.userId])).rows[0].id as string);
}

describe("delegation", () => {
  it("shows a delegated task to the assistant even without access to the business", async () => {
    const id = await delegate(assistantMembership);
    for (const [s, n] of [[assistant, 1], [other, 0], [owner, 1]] as const) {
      const r = await probe(pool, s, (c) => c.query("select count(*)::int n from public.action_items where id = $1", [id]));
      expect(r.rows[0].n).toBe(n);
    }
  });

  it("lets the assistant move the status and post updates, but nothing else", async () => {
    const id = await delegate(assistantMembership);
    await asUser(pool, assistant, async (c) => {
      await c.query("update public.action_items set status = 'done' where id = $1", [id]);
      await c.query("insert into public.action_item_updates (org_id, action_item_id, body) values ($1, $2, 'Sent to Beem')", [org, id]);
    });
    const r = await pool.query("select status, completed_at from public.action_items where id = $1", [id]);
    expect(r.rows[0].status).toBe("done");
    expect(r.rows[0].completed_at).not.toBeNull();
    await expect(probe(pool, assistant, (c) => c.query("update public.action_items set title = 'Something else' where id = $1", [id])))
      .rejects.toThrow(/only change the status/);
    await expect(probe(pool, assistant, (c) => c.query("update public.action_items set owner_membership_id = $2 where id = $1", [id, otherMembership])))
      .rejects.toThrow(/only change the status/);
  });

  it("does not let another assistant touch or read the task's updates", async () => {
    const id = await delegate(assistantMembership);
    const r = await probe(pool, other, (c) => c.query("update public.action_items set status = 'done' where id = $1", [id]));
    expect(r.rowCount).toBe(0);
    await expect(probe(pool, other, (c) => c.query("insert into public.action_item_updates (org_id, action_item_id, body) values ($1, $2, 'x')", [org, id]))).rejects.toThrow();
  });

  it("emails the owner when the delegator asks, and the delegator when the owner reports back", async () => {
    const id = await delegate(assistantMembership, null);
    await asUser(pool, owner, (c) => c.query("select app.notify_task($1, 'owner')", [id]));
    await expect(probe(pool, assistant, (c) => c.query("select app.notify_task($1, 'owner')", [id]))).rejects.toThrow(/not allowed/);
    await asUser(pool, assistant, (c) => c.query("select app.notify_task($1, 'delegator', 'Done, PIN sent')", [id]));
    const r = await pool.query("select kind, to_address from public.outbound_emails where related_id = $1 order by created_at", [id]);
    expect(r.rows.map((x) => x.kind)).toEqual(["task_assigned", "task_update"]);
    expect(r.rows[0].to_address).toBe(assistant.email);
    expect(r.rows[1].to_address).toBe(owner.email);
  });
});
