import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, outsider: Session;
let org: string, biz: string, biz2: string, ownerM: string, deal: string, contact: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "CrmOwner");
  outsider = await createUser(pool, "CrmOutsider");
  org = await createOrg(pool, owner, "crm-org");
  biz = await createBusiness(pool, owner, org, "crm-biz");
  biz2 = await createBusiness(pool, owner, org, "crm-biz-2");
  ownerM = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
  const other = await createOrg(pool, outsider, "crm-other");
  void other;
  contact = await asUser(pool, owner, async (c) => (await c.query(
    "insert into public.contacts (org_id, business_id, full_name, company) values ($1, $2, 'Achieng Otieno', 'Beem Ltd') returning id", [org, biz])).rows[0].id);
  deal = await asUser(pool, owner, async (c) => (await c.query(
    "insert into public.deals (org_id, business_id, name, contact_id, owner_membership_id, value_amount) values ($1, $2, 'Beem POS rollout', $3, $4, 450000) returning id",
    [org, biz, contact, ownerM])).rows[0].id);
});

afterAll(async () => {
  await pool.end();
});

describe("sales pipeline", () => {
  it("links a deal only to a contact of the same business", async () => {
    await expect(asUser(pool, owner, (c) => c.query(
      "insert into public.deals (org_id, business_id, name, contact_id) values ($1, $2, 'Wrong', $3)", [org, biz2, contact]))).rejects.toThrow(/another business/);
  });

  it("stamps the close date when won and clears it when reopened", async () => {
    await asUser(pool, owner, (c) => c.query("update public.deals set stage = 'won' where id = $1", [deal]));
    expect((await pool.query("select closed_at from public.deals where id = $1", [deal])).rows[0].closed_at).not.toBeNull();
    await asUser(pool, owner, (c) => c.query("update public.deals set stage = 'negotiation' where id = $1", [deal]));
    expect((await pool.query("select closed_at from public.deals where id = $1", [deal])).rows[0].closed_at).toBeNull();
  });

  it("keeps a notes log that outsiders cannot read or write", async () => {
    await asUser(pool, owner, (c) => c.query("insert into public.deal_notes (org_id, deal_id, body) values ($1, $2, 'Called Achieng; she wants a pilot')", [org, deal]));
    const r = await probe(pool, outsider, (c) => c.query("select count(*)::int n from public.deal_notes where deal_id = $1", [deal]));
    expect(r.rows[0].n).toBe(0);
    await expect(asUser(pool, outsider, (c) => c.query("insert into public.deal_notes (org_id, deal_id, body) values ($1, $2, 'x')", [org, deal]))).rejects.toThrow(/row-level security/);
  });

  it("puts due follow-ups in the morning briefing", async () => {
    await asUser(pool, owner, (c) => c.query("update public.deals set next_step = 'Send the revised quote', next_step_on = current_date - 1 where id = $1", [deal]));
    const b = (await pool.query("select app.daily_briefing($1) b", [ownerM])).rows[0].b;
    expect(b.followups[0]).toMatchObject({ title: "Beem POS rollout", step: "Send the revised quote", overdue: true });
  });
});
