import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, assistant: Session;
let org: string, ownerMs: string, assistantMs: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "AlertOwner");
  assistant = await createUser(pool, "AlertAssistant");
  org = await createOrg(pool, owner, "alerts-org");
  assistantMs = await addMember(pool, org, assistant, "member");
  ownerMs = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
});

afterAll(async () => {
  await pool.end();
});

async function alerts(s: Session) {
  return (await probe(pool, s, (c) => c.query("select kind, title, body, url from public.notifications order by created_at"))).rows;
}

describe("alerts", () => {
  it("alerts the owner of mail that needs a reply, and the person it is passed to", async () => {
    const id = (await pool.query(
      "insert into public.matters (org_id, title, owner_membership_id, status, counterpart_name) values ($1, 'Samsung contract renewal', $2, 'awaiting_my_response', 'Jane at Samsung') returning id",
      [org, ownerMs])).rows[0].id;
    expect(await alerts(owner)).toContainEqual({ kind: "matter", title: "Needs your reply: Jane at Samsung", body: "Samsung contract renewal", url: `/matters/${id}` });
    await pool.query("update public.matters set delegated_to_membership_id = $2, status = 'delegated' where id = $1", [id, assistantMs]);
    expect(await alerts(assistant)).toContainEqual({ kind: "matter", title: "Mail passed to you: Jane at Samsung", body: "Samsung contract renewal", url: `/matters/${id}` });
    // Old mail found on first connection stays quiet.
    await pool.query("insert into public.matters (org_id, title, owner_membership_id, status, last_activity_at) values ($1, 'Old thread', $2, 'new', now() - interval '3 days')", [org, ownerMs]);
    expect((await alerts(owner)).some((a) => a.body === "Old thread")).toBe(false);
  });

  it("turns task emails to app users into alerts, and nobody else's", async () => {
    const task = (await asUser(pool, owner, (c) => c.query(
      "insert into public.action_items (org_id, title, owner_membership_id, created_by) values ($1, 'Collect the KRA PIN', $2, $3) returning id",
      [org, assistantMs, owner.userId]))).rows[0].id;
    await asUser(pool, owner, (c) => c.query("select app.notify_task($1, 'owner', 'Before Friday')", [task]));
    expect(await alerts(assistant)).toContainEqual(expect.objectContaining({ kind: "task", body: "Collect the KRA PIN", url: `/tasks/${task}` }));
    await pool.query("select app.enqueue_email($1, 'task_assigned', 'someone@example.com', '{\"title\":\"x\",\"task_id\":\"y\"}'::jsonb, 'action_item', null)", [org]);
    const n = (await pool.query("select count(*)::int n from public.notifications where body = 'x'")).rows[0].n;
    expect(n).toBe(0);
  });

  it("tells the person who raised a decision when the committee's views are complete", async () => {
    const id = (await pool.query(
      "insert into public.decisions (org_id, raised_by, title, question, status) values ($1, $2, 'Westlands office', 'Take it?', 'in_review') returning id",
      [org, ownerMs])).rows[0].id;
    await pool.query("select app.record_committee_opinion($1, $2)", [id, JSON.stringify({ seat: "finance", stance: "support", summary: "Affordable." })]);
    expect((await alerts(owner)).some((a) => a.kind === "decision")).toBe(false);
    await pool.query("select app.record_committee_opinion($1, $2)", [id, JSON.stringify({ seat: "chief_of_staff", stance: "support", summary: "Go ahead." })]);
    expect(await alerts(owner)).toContainEqual({ kind: "decision", title: "Committee views are ready", body: "Westlands office", url: `/decisions/${id}` });
  });

  it("sends every new email only to people who ask for it", async () => {
    const account = (await pool.query(
      "insert into public.mail_accounts (org_id, owner_membership_id, label, email_address, imap_host, smtp_host, username, secret_id) values ($1, $2, 'Work', 'me@doage.test', 'mail.doage.test', 'mail.doage.test', 'me', gen_random_uuid()) returning id",
      [org, ownerMs])).rows[0].id;
    const mail = (uid: number) => pool.query(
      "insert into public.mail_messages (org_id, account_id, uid, from_name, from_address, subject, sent_at) values ($1, $2, $3, 'Peter', 'peter@x.test', 'Hello', now())",
      [org, account, uid]);
    await mail(1);
    expect((await alerts(owner)).some((a) => a.kind === "mail")).toBe(false);
    await asUser(pool, owner, (c) => c.query("select public.set_notification_settings(true)"));
    await mail(2);
    expect(await alerts(owner)).toContainEqual({ kind: "mail", title: "New email from Peter", body: "Hello", url: "/mail" });
  });

  it("keeps devices and alerts private, and hands push-send what to deliver", async () => {
    await asUser(pool, owner, (c) => c.query("select public.save_push_subscription('https://fcm.googleapis.com/fcm/send/abc', 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', 'tBHItJI5svbpez7KI4CCXg', 'Android phone, Chrome')"));
    await expect(probe(pool, owner, (c) => c.query("select endpoint from public.push_subscriptions"))).rejects.toThrow(/permission denied/);
    expect((await probe(pool, assistant, (c) => c.query("select count(*)::int n from public.push_subscriptions"))).rows[0].n).toBe(0);
    expect((await probe(pool, assistant, (c) => c.query("select count(*)::int n from public.notifications where user_id = $1", [owner.userId]))).rows[0].n).toBe(0);

    const due = (await pool.query("select app.pushes_due(500) as v")).rows[0].v as { title: string; subscriptions: unknown[] }[];
    const mine = due.filter((d) => d.subscriptions.length > 0);
    expect(mine.length).toBeGreaterThan(0);
    expect(((await pool.query("select app.pushes_due(500) as v")).rows[0].v as unknown[]).length).toBe(0);

    await asUser(pool, owner, (c) => c.query("select public.mark_notifications_read()"));
    expect((await probe(pool, owner, (c) => c.query("select count(*)::int n from public.notifications where read_at is null"))).rows[0].n).toBe(0);
  });
});
