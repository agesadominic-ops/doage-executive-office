import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, member: Session, outsider: Session;
let org: string, otherOrg: string, business: string, ownerMembership: string;

async function refresh() {
  return (await pool.query("select app.refresh_radar($1) as n", [org])).rows[0].n as number;
}
async function signal(key: string) {
  return (await pool.query("select * from public.radar_signals where org_id = $1 and dedupe_key = $2", [org, key])).rows[0];
}
async function visible(s: Session, id: string) {
  const r = await probe(pool, s, (c) => c.query("select count(*)::int n from public.radar_signals where id = $1", [id]));
  return r.rows[0].n as number;
}

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "RadarOwner");
  member = await createUser(pool, "RadarMember");
  outsider = await createUser(pool, "RadarOutsider");
  org = await createOrg(pool, owner, "radar-org");
  await addMember(pool, org, member, "member");
  otherOrg = await createOrg(pool, outsider, "radar-other");
  business = await createBusiness(pool, owner, org, "radar-biz");
  ownerMembership = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
});

afterAll(async () => {
  await pool.end();
});

describe("opportunity radar", () => {
  it("raises an overdue personal task only for its owner, clears it when done and brings it back if it reopens", async () => {
    const item = (await pool.query(
      "insert into public.action_items (org_id, title, due_date, priority, owner_membership_id, created_by) values ($1, 'Send board pack', current_date - 2, 'high', $2, $3) returning id",
      [org, ownerMembership, owner.userId],
    )).rows[0].id;
    await refresh();
    const s = await signal(`overdue_task:${item}`);
    expect(s).toMatchObject({ kind: "warning", category: "overdue_task", importance: "high", status: "open", source_type: "action_item" });
    expect(s.detail).toMatch(/Due/);
    expect(s.recommended_action.length).toBeGreaterThan(5);
    expect(await visible(owner, s.id)).toBe(1);
    expect(await visible(member, s.id)).toBe(0);
    expect(await visible(outsider, s.id)).toBe(0);

    await pool.query("update public.action_items set status = 'done' where id = $1", [item]);
    await refresh();
    expect((await signal(`overdue_task:${item}`)).status).toBe("cleared");

    await pool.query("update public.action_items set status = 'open' where id = $1", [item]);
    await refresh();
    expect((await signal(`overdue_task:${item}`)).status).toBe("open");
  });

  it("finds stalled deals and deals about to close, and hides them from people outside the business", async () => {
    const stalled = (await pool.query(
      "insert into public.deals (org_id, business_id, name, counterparty, stage, value_amount, expected_close) values ($1, $2, 'Bank pilot', 'NCBA', 'negotiation', 2500000, current_date - 5) returning id",
      [org, business],
    )).rows[0].id;
    const closing = (await pool.query(
      "insert into public.deals (org_id, business_id, name, stage, expected_close, next_step) values ($1, $2, 'Distributor deal', 'proposal', current_date + 6, 'Send revised terms') returning id",
      [org, business],
    )).rows[0].id;
    await refresh();
    const w = await signal(`stalled_deal:${stalled}`);
    expect(w).toMatchObject({ kind: "warning", importance: "high", business_id: business });
    expect(w.detail).toContain("KES 2,500,000");
    const o = await signal(`closing_deal:${closing}`);
    expect(o).toMatchObject({ kind: "opportunity", category: "closing_deal" });
    expect(o.recommended_action).toContain("Send revised terms");
    expect(await visible(owner, o.id)).toBe(1);
    expect(await visible(outsider, o.id)).toBe(0);
  });

  it("keeps a dismissed finding dismissed, audits changes and turns a signal into a task", async () => {
    const risk = (await pool.query(
      "insert into public.risks (org_id, business_id, title, likelihood, impact) values ($1, $2, 'Key partner may exit', 4, 5) returning id",
      [org, business],
    )).rows[0].id;
    await refresh();
    const s = await signal(`high_risk:${risk}`);
    expect(s.importance).toBe("critical");
    expect(s.detail).toMatch(/No mitigation recorded/);

    await asUser(pool, owner, (c) => c.query("select public.set_radar_status($1, 'dismissed')", [s.id]));
    await refresh();
    expect((await signal(`high_risk:${risk}`)).status).toBe("dismissed");

    const task = await asUser(pool, owner, (c) => c.query("select public.radar_to_action($1) as id", [s.id]));
    const item = (await pool.query("select title, source_type, source_id, priority from public.action_items where id = $1", [task.rows[0].id])).rows[0];
    expect(item).toEqual({ title: s.title, source_type: "radar", source_id: s.id, priority: "critical" });
    expect((await signal(`high_risk:${risk}`)).status).toBe("actioned");
    const audit = await pool.query("select action from public.audit_events where target_id = $1 order by created_at", [s.id]);
    expect(audit.rows.map((r) => r.action)).toEqual(["radar.dismissed", "radar.actioned"]);

    await expect(probe(pool, outsider, (c) => c.query("select public.set_radar_status($1, 'open')", [s.id]))).rejects.toThrow(/Not found/);
  });

  it("does not let users write signals and checks where AI signals come from", async () => {
    await expect(probe(pool, owner, (c) => c.query("update public.radar_signals set status = 'dismissed'"))).rejects.toThrow(/permission denied/);
    await expect(probe(pool, owner, (c) => c.query("select app.record_radar_signal($1, '{}'::jsonb)", [org]))).rejects.toThrow(/permission denied/);

    const foreign = (await pool.query("select id from public.businesses where org_id = $1 limit 1", [org])).rows[0].id;
    await expect(pool.query("select app.record_radar_signal($1, $2)", [otherOrg, JSON.stringify({
      kind: "warning", category: "unpaid_invoice", title: "Invoice unpaid", detail: "x", impact: "y", recommended_action: "z",
      source_type: "business", source_id: foreign,
    })])).rejects.toThrow(/not found in this organisation/);

    const sig = {
      kind: "opportunity", category: "partnership", title: "Insurer wants a bundled product", importance: "high",
      detail: "An insurer asked about bundling device protection.", impact: "A new distribution channel.",
      recommended_action: "Book an introductory call.", source_type: "business", source_id: business,
    };
    const id = (await pool.query("select app.record_radar_signal($1, $2) as id", [org, JSON.stringify(sig)])).rows[0].id;
    const again = (await pool.query("select app.record_radar_signal($1, $2) as id", [org, JSON.stringify(sig)])).rows[0].id;
    expect(again).toBe(id);
    const row = (await pool.query("select detected_by, business_id from public.radar_signals where id = $1", [id])).rows[0];
    expect(row).toEqual({ detected_by: "ai", business_id: business });
    expect(await visible(owner, id)).toBe(1);
    expect(await visible(outsider, id)).toBe(0);
  });
});

describe("opportunity radar and mail triage", () => {
  it("ignores threads marked as noise or FYI when looking for missing replies", async () => {
    const make = async (triage: string | null) => (await pool.query(
      "insert into public.matters (org_id, title, status, triage, last_activity_at, owner_membership_id) values ($1, $2, 'awaiting_my_response', $3, now() - interval '9 days', $4) returning id",
      [org, `Thread ${triage ?? "unreviewed"}`, triage, ownerMembership],
    )).rows[0].id as string;
    const ids = { noise: await make("noise"), fyi: await make("fyi"), reply: await make("needs_reply"), none: await make(null) };
    await refresh();
    expect(await signal(`unanswered_email:${ids.noise}`)).toBeUndefined();
    expect(await signal(`unanswered_email:${ids.fyi}`)).toBeUndefined();
    expect((await signal(`unanswered_email:${ids.reply}`)).importance).toBe("high");
    expect(await signal(`unanswered_email:${ids.none}`)).toBeDefined();
  });
});
