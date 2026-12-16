import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, admin: Session;
let org: string, ownerMembership: string, account: string, typeId: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "OutboxOwner");
  admin = await createUser(pool, "OutboxAdmin");
  org = await createOrg(pool, owner, "outbox-org");
  await addMember(pool, org, admin, "admin");
  ownerMembership = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
  account = await asUser(pool, owner, async (c) => (await c.query(
    "select public.add_mail_account($1, 'ceo@outbox.example', 'ceo@outbox.example', 'pw', 'mail.outbox.example', 993, 'mail.outbox.example', 465) as id", [org])).rows[0].id);
  typeId = await asUser(pool, owner, async (c) => {
    const page = (await c.query("insert into public.booking_pages (org_id, owner_membership_id, slug, title, timezone) values ($1, $2, 'outbox-ceo', 'Meet the CEO', 'UTC') returning id", [org, ownerMembership])).rows[0].id;
    for (let d = 1; d <= 7; d++) await c.query("insert into public.availability_rules (org_id, page_id, weekday, start_time, end_time) values ($1, $2, $3, '00:00', '23:59')", [org, page, d]);
    return (await c.query("insert into public.meeting_types (org_id, page_id, name, min_notice_hours) values ($1, $2, 'Intro', 1) returning id", [org, page])).rows[0].id;
  });
});

afterAll(async () => {
  await pool.end();
});

async function bookOne(email: string) {
  const slot = (await pool.query("select starts_at from public.booking_slots($1, current_date + 2, 1) limit 1", [typeId])).rows[0].starts_at;
  return (await pool.query("select public.book_meeting($1, $2, 'Grace Wanjiru', $3, null) as r", [typeId, slot, email])).rows[0].r;
}

describe("outbox", () => {
  it("lets only an admin choose one of their own mailboxes as the sender", async () => {
    await expect(probe(pool, admin, (c) => c.query("select public.set_system_sender($1, $2)", [org, account]))).rejects.toThrow(/your own mailboxes/);
    await asUser(pool, owner, (c) => c.query("select public.set_system_sender($1, $2)", [org, account]));
    const r = await pool.query("select sends_system_mail from public.mail_accounts where id = $1", [account]);
    expect(r.rows[0].sends_system_mail).toBe(true);
  });

  it("queues a receipt for the guest and a notice for the host when a meeting is booked", async () => {
    const booked = await bookOne("grace@guest.example");
    const rows = await pool.query("select kind, to_address, payload ? 'token' as has_token from public.outbound_emails where related_id = $1 order by kind", [booked.id]);
    expect(rows.rows).toEqual([
      { kind: "booking_received", to_address: "grace@guest.example", has_token: true },
      { kind: "booking_request_host", to_address: owner.email.toLowerCase(), has_token: false },
    ]);
    // The host confirms: the guest is told.
    await asUser(pool, owner, (c) => c.query("update public.bookings set status = 'confirmed' where id = $1", [booked.id]));
    const after = await pool.query("select count(*)::int n from public.outbound_emails where related_id = $1 and kind = 'booking_confirmed'", [booked.id]);
    expect(after.rows[0].n).toBe(1);
    // The guest cancels with their link: the host is told.
    await pool.query("select public.cancel_booking_by_token($1, $2)", [booked.id, booked.token]);
    const cancel = await pool.query("select to_address from public.outbound_emails where related_id = $1 and kind = 'booking_cancelled_host'", [booked.id]);
    expect(cancel.rows[0].to_address).toBe(owner.email.toLowerCase());
  });

  it("claims due mail, retries failures with back-off and forgets private links once sent", async () => {
    const booked = await bookOne("ann@guest.example");
    const claimed = await pool.query("select * from app.claim_outbound_emails(20)");
    const receipt = claimed.rows.find((r) => r.related_id === undefined && r.to_address === "ann@guest.example");
    expect(receipt).toBeTruthy();
    await pool.query("select app.record_email_result($1, false, 'Connection refused')", [receipt.id]);
    const retry = await pool.query("select status, next_attempt_at > now() as later from public.outbound_emails where id = $1", [receipt.id]);
    expect(retry.rows[0]).toEqual({ status: "queued", later: true });
    await pool.query("update public.outbound_emails set next_attempt_at = now() where id = $1", [receipt.id]);
    await pool.query("select app.claim_outbound_emails(20)");
    await pool.query("select app.record_email_result($1, true)", [receipt.id]);
    const sent = await pool.query("select status, payload ? 'token' as has_token from public.outbound_emails where id = $1", [receipt.id]);
    expect(sent.rows[0]).toEqual({ status: "sent", has_token: false });
    expect(booked.id).toBeTruthy();
  });

  it("shows admins the delivery log but never the private payload", async () => {
    const r = await probe(pool, owner, (c) => c.query("select kind, status from public.outbound_emails where org_id = $1", [org]));
    expect(r.rowCount).toBeGreaterThan(0);
    await expect(probe(pool, owner, (c) => c.query("select payload from public.outbound_emails"))).rejects.toThrow(/permission denied/);
    await expect(probe(pool, owner, (c) => c.query("select * from app.claim_outbound_emails(5)"))).rejects.toThrow(/permission denied/);
  });
});
