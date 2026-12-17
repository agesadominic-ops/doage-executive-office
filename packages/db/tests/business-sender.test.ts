import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, admin: Session, staff: Session;
let org: string, prova: string, doage: string, ownerMembership: string, staffMembership: string;
let orgBox: string, provaBox: string;

const addBox = (address: string) =>
  asUser(pool, owner, async (c) => (await c.query(
    "select public.add_mail_account($1, $2, $2, 'pw', 'mail.example', 993, 'mail.example', 465) as id", [org, address])).rows[0].id as string);

async function taskFor(business: string | null) {
  const id = await asUser(pool, owner, async (c) => (await c.query(
    "insert into public.action_items (org_id, business_id, title, owner_membership_id, created_by) values ($1, $2, 'Send the report', $3, $4) returning id",
    [org, business, staffMembership, owner.userId])).rows[0].id as string);
  await asUser(pool, owner, (c) => c.query("select app.notify_task($1, 'owner')", [id]));
  return id;
}

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "SenderOwner");
  admin = await createUser(pool, "SenderAdmin");
  staff = await createUser(pool, "SenderStaff");
  org = await createOrg(pool, owner, "sender-org");
  prova = await createBusiness(pool, owner, org, "sender-prova");
  doage = await createBusiness(pool, owner, org, "sender-doage");
  await addMember(pool, org, admin, "admin");
  staffMembership = await addMember(pool, org, staff, "assistant");
  ownerMembership = (await pool.query("select id from public.memberships where org_id = $1 and user_id = $2", [org, owner.userId])).rows[0].id;
  orgBox = await addBox("ceo@doage.example");
  provaBox = await addBox("help@prova.example");
  await asUser(pool, owner, (c) => c.query("select public.set_system_sender($1, $2)", [org, orgBox]));
});

afterAll(async () => {
  await pool.end();
});

describe("business sending mailboxes", () => {
  it("lets only an admin choose one of their own mailboxes for a business", async () => {
    await expect(probe(pool, admin, (c) => c.query("select public.set_business_sender($1, $2)", [prova, provaBox]))).rejects.toThrow(/your own mailboxes/);
    await expect(probe(pool, staff, (c) => c.query("select public.set_business_sender($1, $2)", [prova, provaBox]))).rejects.toThrow(/organisation admin/);
    await asUser(pool, owner, (c) => c.query("select public.set_business_sender($1, $2)", [prova, provaBox]));
    const r = await asUser(pool, owner, (c) => c.query("select account_id from public.business_senders where business_id = $1", [prova]));
    expect(r.rows[0].account_id).toBe(provaBox);
    expect(ownerMembership).toBeTruthy();
  });

  it("sends a business's email from its own mailbox under its name, and others from the organisation's", async () => {
    const provaTask = await taskFor(prova);
    const doageTask = await taskFor(doage);
    const rows = (await pool.query("select related_id, business_id from public.outbound_emails where related_id = any($1)", [[provaTask, doageTask]])).rows;
    expect(Object.fromEntries(rows.map((r) => [r.related_id, r.business_id]))).toEqual({ [provaTask]: prova, [doageTask]: doage });

    const provaSender = (await pool.query("select email_address, display_name from app.sender_credentials($1, $2)", [org, prova])).rows[0];
    expect(provaSender).toEqual({ email_address: "help@prova.example", display_name: "sender-prova" });
    const doageSender = (await pool.query("select email_address, display_name from app.sender_credentials($1, $2)", [org, doage])).rows[0];
    expect(doageSender.email_address).toBe("ceo@doage.example");

    const claimed = (await pool.query("select c.business_id from app.claim_outbound_emails(20) c where c.org_id = $1", [org])).rows;
    expect(claimed.map((c) => c.business_id).sort()).toEqual([doage, prova].sort());
  });

  it("falls back to the organisation's mailbox when the business's is cleared", async () => {
    await asUser(pool, owner, (c) => c.query("select public.set_business_sender($1, null)", [prova]));
    const s = (await pool.query("select email_address from app.sender_credentials($1, $2)", [org, prova])).rows[0];
    expect(s.email_address).toBe("ceo@doage.example");
  });
});
