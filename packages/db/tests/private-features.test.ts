import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, member: Session, admin: Session;
let org: string, biz: string, memberMs: string, ownerMs: string, adminMs: string;

const count = async (s: Session, table: string) =>
  (await probe(pool, s, (c) => c.query(`select count(*)::int n from public.${table} where org_id = $1`, [org]))).rows[0].n as number;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "PfOwner");
  member = await createUser(pool, "PfMember");
  admin = await createUser(pool, "PfAdmin");
  org = await createOrg(pool, owner, "private-features");
  biz = await createBusiness(pool, owner, org, "pf-biz");
  memberMs = await addMember(pool, org, member, "member");
  adminMs = await addMember(pool, org, admin, "admin");
  await pool.query("insert into public.business_members (org_id, business_id, membership_id) values ($1, $2, $3)", [org, biz, memberMs]);
  ownerMs = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
  await asUser(pool, owner, (c) => c.query(
    "insert into public.decisions (org_id, raised_by, business_id, title, question) values ($1, $2, $3, 'Hire an MD', 'Who should lead the business?')",
    [org, ownerMs, biz]));
});

afterAll(async () => {
  await pool.end();
});

describe("private features", () => {
  it("hides the committee, the AI team and financials from invited people until they are given access", async () => {
    expect(await count(owner, "decisions")).toBe(1);
    expect(await count(owner, "agents")).toBe(14);
    for (const s of [member, admin]) {
      expect(await count(s, "decisions")).toBe(0);
      expect(await count(s, "agents")).toBe(0);
    }
    await expect(probe(pool, member, (c) => c.query(
      "insert into public.decisions (org_id, raised_by, title, question) values ($1, $2, 'Mine', 'May I?')", [org, memberMs]))).rejects.toThrow(/row-level security/);
    await expect(probe(pool, member, (c) => c.query(
      "insert into public.agent_tasks (org_id, business_id, agent_key, title, brief, requested_by) values ($1, $2, 'finance', 'Runway', 'How long?', $3)",
      [org, biz, member.userId]))).rejects.toThrow(/row-level security/);
  });

  it("lets a team manager give and take away access, but not to themselves", async () => {
    await expect(probe(pool, member, (c) => c.query("select public.set_member_feature($1, 'committee', true)", [memberMs]))).rejects.toThrow(/manages the team/);
    await expect(probe(pool, admin, (c) => c.query("select public.set_member_feature($1, 'committee', true)", [adminMs]))).rejects.toThrow(/your own access/);
    await asUser(pool, admin, (c) => c.query("select public.set_member_feature($1, 'committee', true)", [memberMs]));
    expect(await count(member, "decisions")).toBe(1);
    expect(await count(member, "agents")).toBe(0);
    await asUser(pool, owner, (c) => c.query("select public.set_member_feature($1, 'committee', false)", [memberMs]));
    expect(await count(member, "decisions")).toBe(0);
    const audit = await pool.query("select action from public.audit_events where org_id = $1 and action like 'access.feature%' order by created_at", [org]);
    expect(audit.rows.map((r) => r.action)).toEqual(["access.feature_granted", "access.feature_revoked"]);
  });
});
