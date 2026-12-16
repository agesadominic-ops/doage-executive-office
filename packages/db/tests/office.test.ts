import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, colleague: Session, outsider: Session;
let org: string, ownerMembership: string, account: string, matterId: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "OfficeOwner");
  colleague = await createUser(pool, "OfficeColleague");
  outsider = await createUser(pool, "OfficeOutsider");
  org = await createOrg(pool, owner, "office-org");
  await addMember(pool, org, colleague, "admin");
  await createOrg(pool, outsider, "office-other");
  ownerMembership = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
  account = await asUser(pool, owner, async (c) => {
    const r = await c.query(
      "select public.add_mail_account($1, 'ceo@office.example', 'ceo@office.example', 'pw', 'mail.office.example', 993, 'mail.office.example', 465) as id",
      [org],
    );
    return r.rows[0].id as string;
  });
  await pool.query("select app.record_mail_messages($1, 1, 2, $2)", [account, JSON.stringify([{
    uid: 1, to: ["ceo@office.example"], sent_at: new Date().toISOString(), subject: "Supply agreement",
    from_address: "buyer@client.example", body_text: "Could you send the signed agreement by Friday?",
  }])]);
  matterId = (await pool.query("select id from public.matters where account_id = $1", [account])).rows[0].id;
});

afterAll(async () => {
  await pool.end();
});

describe("executive office", () => {
  it("keeps priorities and notes private to their author, even from admins", async () => {
    await asUser(pool, owner, async (c) => {
      await c.query("insert into public.priorities (org_id, membership_id, title, horizon, matter_id) values ($1, $2, 'Close the supply agreement', 'today', $3)",
        [org, ownerMembership, matterId]);
      await c.query("insert into public.office_notes (org_id, membership_id, title, body) values ($1, $2, 'Board thoughts', 'Private')", [org, ownerMembership]);
    });
    const mine = await probe(pool, owner, (c) => c.query("select title from public.priorities"));
    expect(mine.rows).toEqual([{ title: "Close the supply agreement" }]);
    for (const s of [colleague, outsider]) {
      const p = await probe(pool, s, (c) => c.query("select count(*)::int n from public.priorities"));
      const n = await probe(pool, s, (c) => c.query("select count(*)::int n from public.office_notes"));
      expect(p.rows[0].n).toBe(0);
      expect(n.rows[0].n).toBe(0);
    }
    const colleagueMembership = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, colleague.userId])).rows[0].id;
    // Nobody can write a priority or note into someone else's workspace.
    await expect(probe(pool, colleague, (c) => c.query(
      "insert into public.priorities (org_id, membership_id, title) values ($1, $2, 'Sneaky')", [org, ownerMembership]))).rejects.toThrow(/row-level security/);
    await expect(probe(pool, owner, (c) => c.query(
      "insert into public.office_notes (org_id, membership_id, title) values ($1, $2, 'Sneaky')", [org, colleagueMembership]))).rejects.toThrow(/row-level security/);
    const updated = await probe(pool, colleague, (c) => c.query("update public.priorities set title = 'Changed' returning id"));
    expect(updated.rowCount).toBe(0);
  });

  it("lets the author complete and reorder priorities but not move them to someone else", async () => {
    await asUser(pool, owner, (c) => c.query("update public.priorities set done_at = now(), position = 3"));
    const r = await pool.query("select done_at, position from public.priorities");
    expect(r.rows[0].done_at).not.toBeNull();
    expect(r.rows[0].position).toBe(3);
    await expect(probe(pool, owner, (c) => c.query("update public.priorities set membership_id = gen_random_uuid()")))
      .rejects.toThrow(/permission denied/);
  });

  it("records commitments by hand and from Claude's review, without duplicates", async () => {
    await asUser(pool, owner, (c) => c.query(
      "insert into public.commitments (org_id, owner_membership_id, matter_id, direction, description, counterpart, due_date) values ($1, $2, $3, 'mine', 'Send the signed agreement', 'Buyer', current_date + 2)",
      [org, ownerMembership, matterId]));
    const insight = {
      triage: "needs_reply",
      commitment_items: [
        { direction: "mine", description: "send the signed agreement", due_date: "2026-12-20" },
        { direction: "theirs", description: "Buyer pays the deposit on signature", counterpart: "Buyer" },
        { direction: "sideways", description: "ignored" },
        { direction: "theirs", description: "" },
      ],
    };
    await pool.query("select app.record_matter_insight($1, $2)", [matterId, JSON.stringify(insight)]);
    await pool.query("select app.record_matter_insight($1, $2)", [matterId, JSON.stringify(insight)]);
    const rows = await pool.query("select direction, description, detected_by, owner_membership_id from public.commitments where org_id = $1 order by created_at", [org]);
    expect(rows.rows.map((r) => [r.direction, r.detected_by])).toEqual([["mine", "manual"], ["theirs", "ai"]]);
    expect(rows.rows[1].owner_membership_id).toBe(ownerMembership);
  });

  it("shows matter commitments to whoever can see the matter, and only the author deletes manual ones", async () => {
    const seen = await probe(pool, colleague, (c) => c.query("select count(*)::int n from public.commitments"));
    expect(seen.rows[0].n).toBe(0); // the colleague has no access to this mailbox
    const outsiderSees = await probe(pool, outsider, (c) => c.query("select count(*)::int n from public.commitments"));
    expect(outsiderSees.rows[0].n).toBe(0);

    await asUser(pool, owner, (c) => c.query("update public.commitments set status = 'done' where direction = 'mine'"));
    const done = await pool.query("select completed_at from public.commitments where org_id = $1 and direction = 'mine'", [org]);
    expect(done.rows[0].completed_at).not.toBeNull();

    const delAi = await probe(pool, owner, (c) => c.query("delete from public.commitments where detected_by = 'ai' returning id"));
    expect(delAi.rowCount).toBe(0);
    await expect(probe(pool, owner, (c) => c.query("update public.commitments set detected_by = 'manual'")))
      .rejects.toThrow(/permission denied/);
  });

  it("refuses AI-style or foreign-owner commitments from users", async () => {
    await expect(probe(pool, colleague, (c) => c.query(
      "insert into public.commitments (org_id, owner_membership_id, direction, description) values ($1, $2, 'mine', 'Pretend')", [org, ownerMembership])))
      .rejects.toThrow(/row-level security/);
    await expect(probe(pool, outsider, (c) => c.query(
      "insert into public.commitments (org_id, owner_membership_id, matter_id, direction, description) values ($1, $2, $3, 'mine', 'Pretend')", [org, ownerMembership, matterId])))
      .rejects.toThrow(/row-level security/);
  });
});
