import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { connect, createOrg, createUser, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session;
let org: string;

async function asAnon(sql: string, params: unknown[]) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role anon");
    await c.query(sql, params);
    await c.query("commit");
  } catch (err) {
    await c.query("rollback").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

const resets = async (email: string) =>
  (await pool.query("select org_id, payload from public.outbound_emails where kind = 'password_reset' and to_address = $1", [email.toLowerCase()])).rows;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "ResetOwner");
  org = await createOrg(pool, owner, "reset-org");
});

afterAll(async () => {
  await pool.end();
});

describe("password reset", () => {
  it("queues a reset email from the person's organisation, without any link in it", async () => {
    await asAnon("select public.request_password_reset($1)", [`  ${owner.email.toUpperCase()} `]);
    const rows = await resets(owner.email);
    expect(rows).toHaveLength(1);
    expect(rows[0].org_id).toBe(org);
    expect(Object.keys(rows[0].payload)).toEqual(["name"]);
  });

  it("says nothing and sends nothing for an unknown address", async () => {
    await asAnon("select public.request_password_reset($1)", ["nobody@unknown.example"]);
    await asAnon("select public.request_password_reset($1)", ["not an email"]);
    expect(await resets("nobody@unknown.example")).toHaveLength(0);
  });

  it("sends at most three an hour to one address", async () => {
    for (let n = 0; n < 5; n++) await asAnon("select public.request_password_reset($1)", [owner.email]);
    expect(await resets(owner.email)).toHaveLength(3);
  });
});
