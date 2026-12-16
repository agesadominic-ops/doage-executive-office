import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { ALL_PERMISSIONS, ROLE_KEYS, ROLES } from "@doage/core";
import { connect } from "./helpers";

// The app's copy of roles and permissions must match the database, which enforces them.
let pool: pg.Pool;
beforeAll(() => {
  pool = connect();
});
afterAll(async () => {
  await pool.end();
});

describe("permission matrix", () => {
  it("has the same permission catalogue", async () => {
    const r = await pool.query("select key from public.permissions order by key");
    expect(r.rows.map((x) => x.key)).toEqual([...ALL_PERMISSIONS].sort());
  });

  it("gives every system role the same permissions and MFA rule", async () => {
    for (const key of ROLE_KEYS) {
      const r = await pool.query(
        `select r.requires_mfa, coalesce(array_agg(rp.permission_key order by rp.permission_key) filter (where rp.permission_key is not null), '{}') as perms
         from public.roles r left join public.role_permissions rp on rp.role_id = r.id
         where r.org_id is null and r.key = $1 group by r.requires_mfa`,
        [key],
      );
      expect(r.rowCount, key).toBe(1);
      expect(r.rows[0].requires_mfa, key).toBe(ROLES[key].requiresMfa);
      expect(r.rows[0].perms, key).toEqual([...ROLES[key].permissions].sort());
    }
  });
});
