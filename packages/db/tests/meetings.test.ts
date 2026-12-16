import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, member: Session, outsider: Session;
let org: string, business: string;

const TRANSCRIPT = "Dominic: Thanks for joining. We agreed the pilot starts in January. Wanjiru: We will send the data sharing agreement by Friday.";

async function addMeeting(s: Session, visibility: "private" | "shared", businessId: string | null = null) {
  return asUser(pool, s, async (c) => {
    const r = await c.query(
      "insert into public.meetings (org_id, business_id, title, source, transcript, visibility) values ($1, $2, 'Pilot check-in', 'paste', $3, $4) returning id",
      [org, businessId, TRANSCRIPT, visibility],
    );
    return r.rows[0].id as string;
  });
}
async function sees(s: Session, id: string) {
  return (await probe(pool, s, (c) => c.query("select count(*)::int n from public.meetings where id = $1", [id]))).rows[0].n as number;
}

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "MeetOwner");
  member = await createUser(pool, "MeetMember");
  outsider = await createUser(pool, "MeetOutsider");
  org = await createOrg(pool, owner, "meetings-org");
  await addMember(pool, org, member, "member");
  await createOrg(pool, outsider, "meetings-other");
  business = await createBusiness(pool, owner, org, "meet-biz");
});

afterAll(async () => {
  await pool.end();
});

describe("meeting notetaker", () => {
  it("keeps private meetings to their creator and shares business meetings with the business", async () => {
    const mine = await addMeeting(member, "private");
    expect(await sees(member, mine)).toBe(1);
    expect(await sees(owner, mine)).toBe(0);
    expect(await sees(outsider, mine)).toBe(0);
    const shared = await addMeeting(owner, "shared", business);
    expect(await sees(owner, shared)).toBe(1);
    expect(await sees(outsider, shared)).toBe(0);
  });

  it("lets people edit details but never write the notes themselves", async () => {
    const id = await addMeeting(member, "private");
    await asUser(pool, member, (c) => c.query("update public.meetings set title = 'Pilot kick-off' where id = $1", [id]));
    await expect(probe(pool, member, (c) => c.query("update public.meetings set summary = 'Made up', status = 'notes_ready' where id = $1", [id])))
      .rejects.toThrow(/permission denied/);
    await expect(probe(pool, member, (c) => c.query("select app.record_meeting_notes($1, '{}'::jsonb)", [id]))).rejects.toThrow(/permission denied/);
  });

  it("turns the review's notes into agenda tasks and promises linked to the meeting, once", async () => {
    const id = await addMeeting(owner, "shared", business);
    const notes = {
      summary: "The pilot starts in January.",
      key_points: ["Pilot starts in January"], decisions: ["Start the pilot in January"], open_questions: ["Who signs for the bank?"],
      action_items: [{ title: "Prepare pilot onboarding pack", owner: "Dominic", due_date: "2027-01-05" }, { title: "" }],
      commitments: [
        { direction: "theirs", description: "Send the data sharing agreement", counterpart: "Wanjiru", due_date: "2026-12-19" },
        { direction: "sideways", description: "Ignored" },
      ],
    };
    await pool.query("select app.record_meeting_notes($1, $2)", [id, JSON.stringify(notes)]);
    const m = (await pool.query("select status, summary, jsonb_array_length(decisions) d from public.meetings where id = $1", [id])).rows[0];
    expect(m).toEqual({ status: "notes_ready", summary: "The pilot starts in January.", d: 1 });
    const tasks = (await pool.query("select title, business_id, due_date::text, owner_label from public.action_items where source_type = 'meeting' and source_id = $1", [id])).rows;
    expect(tasks).toEqual([{ title: "Prepare pilot onboarding pack", business_id: business, due_date: "2027-01-05", owner_label: "Dominic" }]);
    const promises = (await pool.query("select direction, counterpart, detected_by from public.commitments where meeting_id = $1", [id])).rows;
    expect(promises).toEqual([{ direction: "theirs", counterpart: "Wanjiru", detected_by: "ai" }]);
    await expect(pool.query("select app.record_meeting_notes($1, $2)", [id, JSON.stringify(notes)])).rejects.toThrow(/already recorded/);
    const audit = (await pool.query("select action from public.audit_events where target_id = $1 order by created_at", [id])).rows.map((r) => r.action);
    expect(audit).toEqual(["meeting.added", "meeting.notes_ready"]);
  });
});
