import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, colleague: Session, outsider: Session;
let org: string, account: string;
let nextUid = 1;

async function deliver(messages: Array<Record<string, unknown>>) {
  const rows = messages.map((m) => ({ uid: nextUid++, to: ["ceo@matters.example"], sent_at: new Date().toISOString(), ...m }));
  await pool.query("select app.record_mail_messages($1, 1, $2, $3)", [account, nextUid, JSON.stringify(rows)]);
  return rows.map((r) => r.uid);
}

async function matter(subjectKey: string) {
  const r = await pool.query("select * from public.matters where account_id = $1 and thread_key = $2", [account, subjectKey]);
  return r.rows[0];
}

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "MatterOwner");
  colleague = await createUser(pool, "MatterColleague");
  outsider = await createUser(pool, "MatterOutsider");
  org = await createOrg(pool, owner, "matters-org");
  await addMember(pool, org, colleague, "admin");
  await createOrg(pool, outsider, "matters-other");
  account = await asUser(pool, owner, async (c) => {
    const r = await c.query(
      "select public.add_mail_account($1, 'ceo@matters.example', 'ceo@matters.example', 'pw', 'mail.matters.example', 993, 'mail.matters.example', 465) as id",
      [org],
    );
    return r.rows[0].id as string;
  });
});

afterAll(async () => {
  await pool.end();
});

describe("pending matters", () => {
  it("opens a matter for mail that asks for a response, and ignores bulk mail", async () => {
    await deliver([
      { subject: "Safaricom pilot terms", from_address: "lead@partner.example", from_name: "Lead",
        body_text: "Hi Dominic,\nCould you confirm the pilot start date by Friday?\n\nOn Mon, someone wrote:\n> old text" },
      { subject: "Weekly digest", from_address: "news@media.example", body_text: "Top stories? Click here. Unsubscribe" },
      { subject: "Your login code", from_address: "no-reply@service.example", body_text: "Can you see this?" },
      { subject: "FYI", from_address: "friend@partner.example", body_text: "Sharing the deck for your records." },
    ]);
    const m = await matter("safaricom pilot terms");
    expect(m.status).toBe("awaiting_my_response");
    expect(m.detected_by).toBe("rules");
    expect(m.reason).toBe("Mentions a deadline or urgency");
    expect(m.summary).not.toContain("old text");
    const all = await pool.query("select thread_key from public.matters where account_id = $1", [account]);
    expect(all.rows.map((r) => r.thread_key)).toEqual(["safaricom pilot terms"]);
    const events = await pool.query("select type, to_status from public.matter_events where matter_id = $1", [m.id]);
    expect(events.rows).toEqual([{ type: "opened", to_status: "awaiting_my_response" }]);
  });

  it("does not resolve a matter when the email is read, only when answered it waits on the other side", async () => {
    const m = await matter("safaricom pilot terms");
    await pool.query("select app.record_mail_flags($1, $2)", [account, JSON.stringify([{ uid: 1, seen: true, answered: false }])]);
    expect((await matter("safaricom pilot terms")).status).toBe("awaiting_my_response");
    await pool.query("select app.record_mail_flags($1, $2)", [account, JSON.stringify([{ uid: 1, seen: true, answered: true }])]);
    expect((await matter("safaricom pilot terms")).status).toBe("awaiting_external_response");
    // Their reply asks again: back to me.
    await deliver([{ subject: "RE: Safaricom pilot terms", from_address: "lead@partner.example", body_text: "Thanks. Can you also share the budget?" }]);
    const after = await matter("safaricom pilot terms");
    expect(after.id).toBe(m.id);
    expect(after.status).toBe("awaiting_my_response");
  });

  it("leaves human statuses alone and reopens resolved matters on new requests", async () => {
    await asUser(pool, owner, (c) => c.query("update public.matters set status = 'in_progress' where thread_key = 'safaricom pilot terms'"));
    await deliver([{ subject: "Re: Safaricom pilot terms", from_address: "lead@partner.example", body_text: "Any update please?" }]);
    expect((await matter("safaricom pilot terms")).status).toBe("in_progress");

    await asUser(pool, owner, (c) => c.query("update public.matters set status = 'resolved' where thread_key = 'safaricom pilot terms'"));
    const resolved = await matter("safaricom pilot terms");
    expect(resolved.resolved_at).not.toBeNull();
    await deliver([{ subject: "Re: Safaricom pilot terms", from_address: "lead@partner.example", body_text: "One more question: who signs?" }]);
    const reopened = await matter("safaricom pilot terms");
    expect(reopened.status).toBe("awaiting_my_response");
    expect(reopened.resolved_at).toBeNull();
    const history = await pool.query(
      "select from_status, to_status, actor_id is not null as by_person from public.matter_events where matter_id = $1 and type = 'status' order by created_at, id",
      [reopened.id],
    );
    expect(history.rows.at(-1)).toEqual({ from_status: "resolved", to_status: "awaiting_my_response", by_person: false });
    expect(history.rows.some((r) => r.to_status === "resolved" && r.by_person)).toBe(true);
  });

  it("marks matters past their due date as overdue", async () => {
    await asUser(pool, owner, (c) =>
      c.query("update public.matters set due_date = current_date - 1, status = 'awaiting_my_response' where thread_key = 'safaricom pilot terms'"),
    );
    await pool.query("select app.mark_overdue_matters()");
    expect((await matter("safaricom pilot terms")).status).toBe("overdue");
  });

  it("requires someone to delegate to", async () => {
    await expect(
      asUser(pool, owner, (c) => c.query("update public.matters set status = 'delegated' where thread_key = 'safaricom pilot terms'")),
    ).rejects.toThrow(/delegated to/);
  });

  it("shows mailbox matters only to people who can read that mailbox", async () => {
    const mine = await probe(pool, owner, (c) => c.query("select id from public.matters"));
    expect(mine.rowCount).toBe(1);
    for (const other of [colleague, outsider]) {
      const r = await probe(pool, other, (c) => c.query("select id from public.matters"));
      expect(r.rowCount).toBe(0);
      const ev = await probe(pool, other, (c) => c.query("select id from public.matter_events"));
      expect(ev.rowCount).toBe(0);
    }
    await expect(
      probe(pool, owner, (c) => c.query("update public.matters set detected_by = 'ai'")),
    ).rejects.toThrow(/permission denied/);
    await expect(probe(pool, owner, (c) => c.query("select app.refresh_matters($1)", [account]))).rejects.toThrow(/permission denied/);
  });

  it("lets people add their own matters and notes", async () => {
    const id = await asUser(pool, colleague, async (c) => {
      const ms = await c.query("select app.current_membership($1) as m", [org]);
      const r = await c.query(
        "insert into public.matters (org_id, title, owner_membership_id, status) values ($1, 'Board pack for January', $2, 'in_progress') returning id",
        [org, ms.rows[0].m],
      );
      return r.rows[0].id as string;
    });
    await asUser(pool, colleague, async (c) => {
      const me = await c.query("select auth.uid() as u");
      await c.query("insert into public.matter_events (org_id, matter_id, type, actor_id, note) values ($1, $2, 'note', $3, 'Asked finance')", [org, id, me.rows[0].u]);
    });
    const seen = await probe(pool, colleague, (c) => c.query("select title from public.matters"));
    expect(seen.rows).toEqual([{ title: "Board pack for January" }]);
    const hidden = await probe(pool, owner, (c) => c.query("select 1 from public.matters where id = $1", [id]));
    expect(hidden.rowCount).toBe(0);
  });
});

describe("Claude's review", () => {
  it("records an insight, hides noise without closing it, and respects a person's triage", async () => {
    await deliver([{ subject: "Grow your revenue 10x", from_address: "sales@coldpitch.example", body_text: "Can we book a call?" }]);
    const cold = await matter("grow your revenue 10x");
    expect(cold.status).toBe("awaiting_my_response");
    await pool.query("select app.record_matter_insight($1, $2)", [cold.id, JSON.stringify({ triage: "noise", summary: "Cold sales pitch." })]);
    const after = await matter("grow your revenue 10x");
    expect(after.triage).toBe("noise");
    expect(after.status).toBe("awaiting_my_response");
    expect(after.detected_by).toBe("ai");
    expect(after.reviewed_at).not.toBeNull();

    await asUser(pool, owner, (c) => c.query("update public.matters set triage = 'needs_reply' where id = $1", [cold.id]));
    await pool.query("select app.record_matter_insight($1, $2)", [cold.id, JSON.stringify({ triage: "noise", due_date: "2027-01-05", open_questions: ["When?"] })]);
    const kept = await matter("grow your revenue 10x");
    expect(kept.triage).toBe("needs_reply");
    expect(kept.triage_overridden).toBe(true);
    expect(kept.due_date).toBeTruthy();
    expect(kept.insight).toEqual({ open_questions: ["When?"] });
    await expect(probe(pool, owner, (c) => c.query("select app.record_matter_insight($1, '{}')", [cold.id]))).rejects.toThrow(/permission denied/);
  });

  it("opens a matter for mail the rules missed", async () => {
    const [uid] = await deliver([{ subject: "Board seat", from_address: "investor@fund.example", body_text: "We would like you on the board." }]);
    expect(await matter("board seat")).toBeUndefined();
    const msg = await pool.query("select id from public.mail_messages where account_id = $1 and uid = $2", [account, uid]);
    const id = (await pool.query("select app.open_matter_from_message($1, $2) as id", [msg.rows[0].id, JSON.stringify({ triage: "needs_reply", summary: "Board invitation." })])).rows[0].id;
    const m = await matter("board seat");
    expect(m.id).toBe(id);
    expect(m.triage).toBe("needs_reply");
    expect(m.summary).toBe("Board invitation.");
  });
});
