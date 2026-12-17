import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createOrg, createUser, probe, type Session } from "./helpers";

let pool: pg.Pool;
let owner: Session, staff: Session;
let org: string;

beforeAll(async () => {
  pool = connect();
  owner = await createUser(pool, "BackupOwner");
  staff = await createUser(pool, "BackupStaff");
  org = await createOrg(pool, owner, "backup-org");
  await addMember(pool, org, staff, "admin");
});

afterAll(async () => {
  await pool.end();
});

describe("backups", () => {
  it("lists every company table and leaves out tokens and secrets", async () => {
    const r = await pool.query("select table_name, skip_columns from app.backup_tables()");
    const tables = new Map(r.rows.map((x) => [x.table_name as string, x.skip_columns as string[]]));
    for (const t of ["action_items", "deals", "contacts", "office_notes", "staff_requests", "strategy_kpis", "mail_messages"]) expect(tables.has(t)).toBe(true);
    for (const t of ["outbound_emails", "invitations", "push_subscriptions", "data_backups"]) expect(tables.has(t)).toBe(false);
    expect(tables.get("bookings")).toContain("manage_token_hash");
    expect(tables.get("mail_accounts")).toContain("secret_id");
  });

  it("shows backups to owners only, and lets only owners ask for one", async () => {
    await pool.query("select app.record_backup($1, $2, 2048, 50, 300, 'monthly', null)", [org, `${org}/2026-12-monthly.json.gz`]);
    const mine = await probe(pool, owner, (c) => c.query("select path, rows_total from public.data_backups where org_id = $1", [org]));
    expect(mine.rows).toEqual([{ path: `${org}/2026-12-monthly.json.gz`, rows_total: 300 }]);
    const theirs = await probe(pool, staff, (c) => c.query("select path from public.data_backups where org_id = $1", [org]));
    expect(theirs.rows).toEqual([]);
    await expect(asUser(pool, staff, (c) => c.query("select public.request_backup($1)", [org]))).rejects.toThrow(/Only an owner/);
    await asUser(pool, owner, (c) => c.query("select public.request_backup($1)", [org]));
  });

  it("asks for at most one backup an hour", async () => {
    await pool.query("select app.record_backup($1, $2, 1024, 50, 300, 'manual', $3)", [org, `${org}/now-on-request.json.gz`, owner.userId]);
    await expect(asUser(pool, owner, (c) => c.query("select public.request_backup($1)", [org]))).rejects.toThrow(/in the last hour/);
  });

  it("finds backups past their keeping time", async () => {
    await pool.query("update public.data_backups set created_at = now() - interval '13 months' where path = $1", [`${org}/2026-12-monthly.json.gz`]);
    await pool.query("update public.data_backups set created_at = now() - interval '31 days' where path = $1", [`${org}/now-on-request.json.gz`]);
    const r = await pool.query("select path from app.expired_backups() where path like $1 order by path", [`${org}/%`]);
    expect(r.rows.map((x) => x.path)).toEqual([`${org}/2026-12-monthly.json.gz`, `${org}/now-on-request.json.gz`]);
  });
});
