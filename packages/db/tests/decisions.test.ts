import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, member: Session, admin: Session, outsider: Session;
let org: string, memberMembership: string;

const OPTIONS = JSON.stringify([{ label: "Sign the lease" }, { label: "Keep looking" }]);

async function raise(s: Session, membership: string, status = "draft") {
  return asUser(pool, s, async (c) => {
    const r = await c.query(
      "insert into public.decisions (org_id, raised_by, title, question, options, status) values ($1, $2, 'New office', 'Should we take the Westlands office?', $3, $4) returning id",
      [org, membership, OPTIONS, status],
    );
    return r.rows[0].id as string;
  });
}

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "DecOwner");
  member = await createUser(pool, "DecMember");
  admin = await createUser(pool, "DecAdmin");
  outsider = await createUser(pool, "DecOutsider");
  org = await createOrg(pool, owner, "decisions-org");
  await addMember(pool, org, member, "member");
  await addMember(pool, org, admin, "admin");
  await createOrg(pool, outsider, "decisions-other");
  memberMembership = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, member.userId])).rows[0].id;
});

afterAll(async () => {
  await pool.end();
});

describe("decision room", () => {
  it("shows a decision to whoever raised it and to approvers, not to others", async () => {
    const id = await raise(member, memberMembership);
    for (const [s, n] of [[member, 1], [owner, 1], [admin, 0], [outsider, 0]] as const) {
      const r = await probe(pool, s, (c) => c.query("select count(*)::int n from public.decisions where id = $1", [id]));
      expect(r.rows[0].n).toBe(n);
    }
  });

  it("lets only a person with decisions.approve approve, and never the AI review", async () => {
    const id = await raise(member, memberMembership, "in_review");
    await expect(probe(pool, member, (c) => c.query("update public.decisions set status = 'approved', chosen_option = 0 where id = $1", [id])))
      .rejects.toThrow(/Only a person who can approve/);
    // A committee opinion is advice only.
    await pool.query("select app.record_committee_opinion($1, $2)", [id, JSON.stringify({
      seat: "finance", stance: "support", recommended_option: 0, summary: "Rent is within budget.", risks: ["Five-year lock-in"],
    })]);
    const still = await pool.query("select status, decided_by from public.decisions where id = $1", [id]);
    expect(still.rows[0]).toEqual({ status: "in_review", decided_by: null });
    // Without a signed-in person (as a scheduled job would run) approval is refused too.
    await expect(pool.query("update public.decisions set status = 'approved', chosen_option = 0 where id = $1", [id]))
      .rejects.toThrow(/Only a person who can approve/);
    await asUser(pool, owner, (c) => c.query("update public.decisions set status = 'approved', chosen_option = 0, decision_note = 'Go ahead' where id = $1", [id]));
    const done = await pool.query("select status, chosen_option, decided_by = $2 as by_owner, decided_at is not null as stamped from public.decisions where id = $1", [id, owner.userId]);
    expect(done.rows[0]).toEqual({ status: "approved", chosen_option: 0, by_owner: true, stamped: true });
    const audit = await pool.query("select action from public.audit_events where target_id = $1 order by created_at", [id]);
    expect(audit.rows.map((r) => r.action)).toEqual(["decision.raised", "decision.approved"]);
  });

  it("needs a chosen option to approve, and keeps closed decisions closed", async () => {
    const id = await raise(member, memberMembership, "in_review");
    await expect(probe(pool, owner, (c) => c.query("update public.decisions set status = 'approved' where id = $1", [id]))).rejects.toThrow(/check constraint/);
    await expect(probe(pool, owner, (c) => c.query("update public.decisions set status = 'approved', chosen_option = 4 where id = $1", [id]))).rejects.toThrow(/does not exist/);
    await asUser(pool, owner, (c) => c.query("update public.decisions set status = 'rejected' where id = $1", [id]));
    await expect(probe(pool, member, (c) => c.query("update public.decisions set title = 'Reopened' where id = $1", [id]))).rejects.toThrow(/closed/);
    await expect(probe(pool, owner, (c) => c.query("update public.decisions set status = 'in_review' where id = $1", [id]))).rejects.toThrow(/cannot become/);
  });

  it("does not let a new decision start approved or let users write opinions", async () => {
    await expect(raise(member, memberMembership, "approved")).rejects.toThrow(/starts as a draft/);
    const id = await raise(member, memberMembership, "in_review");
    await expect(probe(pool, owner, (c) => c.query(
      "insert into public.committee_opinions (org_id, decision_id, seat, stance, summary) values ($1, $2, 'finance', 'support', 'Fine')", [org, id])))
      .rejects.toThrow(/permission denied/);
    await expect(probe(pool, owner, (c) => c.query("select app.record_committee_opinion($1, '{}'::jsonb)", [id]))).rejects.toThrow(/permission denied/);
    const seen = await probe(pool, member, (c) => c.query("select count(*)::int n from public.committee_opinions where decision_id = $1", [id]));
    expect(seen.rows[0].n).toBe(0);
  });
});
