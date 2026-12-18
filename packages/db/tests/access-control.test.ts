import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type pg from "pg";
import { addMember, asUser, connect, createBusiness, createOrg, createUser, grantFeature, probe, type Session } from "./helpers";

let pool: pg.Pool;
let ownerA: Session, ownerB: Session, member: Session, viewer: Session, assistant: Session, admin: Session, outsider: Session;
let orgA: string, orgB: string, bizX: string, bizY: string, bizB: string;

beforeAll(async () => {
  pool = connect();
  ownerA = await createUser(pool, "OwnerA");
  ownerB = await createUser(pool, "OwnerB");
  member = await createUser(pool, "Member");
  viewer = await createUser(pool, "Viewer");
  assistant = await createUser(pool, "Assistant");
  admin = await createUser(pool, "Admin");
  outsider = await createUser(pool, "Outsider");

  orgA = await createOrg(pool, ownerA, "org-a");
  orgB = await createOrg(pool, ownerB, "org-b");
  bizX = await createBusiness(pool, ownerA, orgA, "biz-x");
  bizY = await createBusiness(pool, ownerA, orgA, "biz-y");
  bizB = await createBusiness(pool, ownerB, orgB, "biz-b");

  const memberMs = await addMember(pool, orgA, member, "member");
  const viewerMs = await addMember(pool, orgA, viewer, "viewer");
  const assistantMs = await addMember(pool, orgA, assistant, "assistant");
  await addMember(pool, orgA, admin, "admin");
  await pool.query("insert into public.business_members (org_id, business_id, membership_id) values ($1, $2, $3), ($1, $2, $4)", [orgA, bizX, memberMs, viewerMs]);
  await pool.query(
    "insert into public.access_grants (org_id, grantee_membership_id, resource_type, resource_id, permissions) values ($1, $2, 'business', $3, '{business.view}')",
    [orgA, assistantMs, bizY],
  );

  for (const [org, biz, owner] of [[orgA, bizX, ownerA], [orgA, bizY, ownerA], [orgB, bizB, ownerB]] as const) {
    await asUser(pool, owner, (c) =>
      c.query("insert into public.contacts (org_id, business_id, full_name) values ($1, $2, $3)", [org, biz, `contact-${biz}`]),
    );
  }
});

afterAll(async () => {
  await pool.end();
});

const ids = (r: pg.QueryResult) => r.rows.map((x) => x.id as string).sort();

describe("schema hygiene", () => {
  it("enables RLS on every table in the public schema", async () => {
    const r = await pool.query(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(r.rows.map((x) => x.relname)).toEqual([]);
  });

  it("limits signed-in users to column-level updates on sensitive tables", async () => {
    const r = await pool.query(
      `select table_name, privilege_type from information_schema.role_table_grants
       where grantee = 'authenticated' and table_schema = 'public'
         and table_name in ('invitations', 'memberships', 'organisations', 'profiles', 'audit_events')
         and privilege_type in ('INSERT', 'UPDATE', 'TRUNCATE')`,
    );
    expect(r.rows).toEqual([]);
  });

  it("gives the anon role no table access", async () => {
    const r = await pool.query(
      `select table_name from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public'`,
    );
    expect(r.rowCount).toBe(0);
  });
});

describe("tenant isolation", () => {
  it("owners see only their own organisation", async () => {
    const a = await probe(pool, ownerA, (c) => c.query("select id from public.organisations"));
    expect(ids(a)).toEqual([orgA]);
    const b = await probe(pool, ownerB, (c) => c.query("select id from public.organisations"));
    expect(ids(b)).toEqual([orgB]);
  });

  it("owners see only their own businesses and contacts", async () => {
    const biz = await probe(pool, ownerA, (c) => c.query("select id from public.businesses"));
    expect(ids(biz)).toEqual([bizX, bizY].sort());
    const contacts = await probe(pool, ownerB, (c) => c.query("select business_id as id from public.contacts"));
    expect(ids(contacts)).toEqual([bizB]);
  });

  it("an outsider sees nothing at all", async () => {
    for (const table of ["organisations", "businesses", "contacts", "memberships", "audit_events", "action_items"]) {
      const r = await probe(pool, outsider, (c) => c.query(`select 1 from public.${table}`));
      expect(r.rowCount, table).toBe(0);
    }
  });

  it("blocks writing into another tenant's business", async () => {
    await expect(
      probe(pool, ownerA, (c) => c.query("insert into public.contacts (org_id, business_id, full_name) values ($1, $2, 'x')", [orgB, bizB])),
    ).rejects.toThrow(/row-level security/);
    // Pointing a row of org A at org B's business fails the composite foreign key.
    await expect(
      probe(pool, ownerA, (c) => c.query("insert into public.contacts (org_id, business_id, full_name) values ($1, $2, 'x')", [orgA, bizB])),
    ).rejects.toThrow();
  });

  it("cannot update another tenant's rows", async () => {
    const r = await probe(pool, ownerA, (c) => c.query("update public.contacts set full_name = 'hacked' where business_id = $1", [bizB]));
    expect(r.rowCount).toBe(0);
  });
});

describe("per-business separation", () => {
  it("a member sees and edits only businesses they belong to", async () => {
    const biz = await probe(pool, member, (c) => c.query("select id from public.businesses"));
    expect(ids(biz)).toEqual([bizX]);
    const upd = await probe(pool, member, (c) => c.query("update public.contacts set notes = 'ok' where business_id in ($1, $2)", [bizX, bizY]));
    expect(upd.rowCount).toBe(1);
  });

  it("a viewer can read but not change their business", async () => {
    const biz = await probe(pool, viewer, (c) => c.query("select id from public.businesses"));
    expect(ids(biz)).toEqual([bizX]);
    const upd = await probe(pool, viewer, (c) => c.query("update public.contacts set notes = 'no' where business_id = $1", [bizX]));
    expect(upd.rowCount).toBe(0);
  });

  it("keeps monthly financials to the business, one row per month and currency", async () => {
    // Financials are private until someone is given access.
    await expect(probe(pool, member, (c) => c.query(
      "insert into public.financials (org_id, business_id, period, revenue) values ($1, $2, '2026-10-01', 5)", [orgA, bizX]))).rejects.toThrow(/row-level security/);
    for (const s of [member, viewer]) await grantFeature(pool, orgA, s, "financials");
    await asUser(pool, member, (c) => c.query(
      "insert into public.financials (org_id, business_id, period, revenue, expenses, cash_balance) values ($1, $2, '2026-11-17', 1000, 400, -50)", [orgA, bizX]));
    const row = await pool.query("select period::text from public.financials where business_id = $1", [bizX]);
    expect(row.rows).toEqual([{ period: "2026-11-01" }]);
    await expect(probe(pool, member, (c) => c.query(
      "insert into public.financials (org_id, business_id, period, revenue) values ($1, $2, '2026-11-02', 5)", [orgA, bizX]))).rejects.toThrow(/duplicate key/);
    const seenByViewer = await probe(pool, viewer, (c) => c.query("select count(*)::int n from public.financials"));
    expect(seenByViewer.rows[0].n).toBe(1);
    const viewerUpd = await probe(pool, viewer, (c) => c.query("update public.financials set revenue = 1 returning id"));
    expect(viewerUpd.rowCount).toBe(0);
    for (const s of [ownerB, outsider]) {
      const n = await probe(pool, s, (c) => c.query("select count(*)::int n from public.financials"));
      expect(n.rows[0].n).toBe(0);
    }
    await expect(probe(pool, member, (c) => c.query(
      "insert into public.financials (org_id, business_id, period) values ($1, $2, '2026-11-01')", [orgA, bizY]))).rejects.toThrow(/row-level security/);
  });

  it("an assistant sees only what a grant gives", async () => {
    const biz = await probe(pool, assistant, (c) => c.query("select id from public.businesses"));
    expect(ids(biz)).toEqual([bizY]);
  });

  it("an expired grant gives nothing", async () => {
    await pool.query("update public.access_grants set expires_at = now() - interval '1 minute' where resource_id = $1", [bizY]);
    const biz = await probe(pool, assistant, (c) => c.query("select id from public.businesses"));
    expect(biz.rowCount).toBe(0);
    await pool.query("update public.access_grants set expires_at = null where resource_id = $1", [bizY]);
  });
});

describe("MFA enforcement", () => {
  it("roles that require MFA get no data without an aal2 session", async () => {
    const weak = { ...ownerA, aal: "aal1" as const };
    const biz = await probe(pool, weak, (c) => c.query("select id from public.businesses"));
    expect(biz.rowCount).toBe(0);
    // They can still read their own membership, so the app can route them to MFA.
    const ms = await probe(pool, weak, (c) => c.query("select id from public.memberships"));
    expect(ms.rowCount).toBe(1);
  });

  it("roles without the MFA rule keep access at aal1", async () => {
    const biz = await probe(pool, { ...member, aal: "aal1" }, (c) => c.query("select id from public.businesses"));
    expect(ids(biz)).toEqual([bizX]);
  });
});

describe("role escalation guards", () => {
  it("an admin cannot make someone an owner", async () => {
    await expect(
      probe(pool, admin, (c) =>
        c.query(
          "update public.memberships set role_id = (select id from public.roles where org_id is null and key = 'owner') where user_id = $1 and org_id = $2",
          [member.userId, orgA],
        ),
      ),
    ).rejects.toThrow(/owner/);
  });

  it("nobody can change their own membership", async () => {
    const r = await probe(pool, admin, (c) =>
      c.query("update public.memberships set status = 'active' where user_id = $1", [admin.userId]),
    );
    expect(r.rowCount).toBe(0);
  });

  it("a tenant cannot change its own plan", async () => {
    await expect(
      probe(pool, ownerA, (c) => c.query("update public.organisations set plan_id = null where id = $1", [orgA])),
    ).rejects.toThrow(/permission denied/);
  });

  it("a member cannot create businesses", async () => {
    await expect(
      probe(pool, member, (c) => c.query("insert into public.businesses (org_id, name, slug) values ($1, 'Nope', 'nope')", [orgA])),
    ).rejects.toThrow(/row-level security/);
  });
});

describe("invitations", () => {
  it("queues an invitation email and lets only the invited address accept once", async () => {
    const invitee = await createUser(pool, "Invitee");
    const invId = await asUser(pool, ownerA, async (c) => {
      const r = await c.query(
        "select public.create_invitation($1, $2, 'assistant', $3::uuid[], $4::jsonb) as id",
        [orgA, invitee.email, [bizX], JSON.stringify([{ resource_type: "business", resource_id: bizY, permissions: ["business.view"] }])],
      );
      return r.rows[0].id as string;
    });
    const job = await pool.query("select payload from public.outbound_emails where kind = 'invitation' and related_id = $1", [invId]);
    expect(job.rowCount).toBe(1);
    const token = job.rows[0].payload.token as string;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const stored = await pool.query("select token_hash from public.invitations where id = $1", [invId]);
    expect(stored.rows[0].token_hash).not.toBe(token);

    await expect(probe(pool, outsider, (c) => c.query("select public.accept_invitation($1)", [token]))).rejects.toThrow(/different email/);

    await asUser(pool, invitee, (c) => c.query("select public.accept_invitation($1)", [token]));
    const biz = await probe(pool, invitee, (c) => c.query("select id from public.businesses"));
    expect(ids(biz)).toEqual([bizX, bizY].sort());

    await expect(probe(pool, invitee, (c) => c.query("select public.accept_invitation($1)", [token]))).rejects.toThrow(/invalid or expired/);
  });

  it("shows an invited person their invitation and stops them creating a separate company", async () => {
    const invitee = await createUser(pool, "Joiner");
    await asUser(pool, ownerA, (c) => c.query("select public.create_invitation($1, $2, 'member', $3::uuid[])", [orgA, invitee.email.toUpperCase(), [bizX]]));
    const mine = await probe(pool, invitee, (c) => c.query("select * from public.my_invitations()"));
    expect(mine.rowCount).toBe(1);
    expect(mine.rows[0].businesses).toEqual(["biz-x"]);
    const others = await probe(pool, outsider, (c) => c.query("select * from public.my_invitations()"));
    expect(others.rowCount).toBe(0);

    await expect(probe(pool, invitee, (c) => c.query("select public.create_organisation('Stray', 'stray-co')"))).rejects.toThrow(/invited to/);
    await expect(probe(pool, outsider, (c) => c.query("select public.accept_my_invitation($1)", [mine.rows[0].invitation_id]))).rejects.toThrow(/different email/);

    const joined = await asUser(pool, invitee, (c) => c.query("select public.accept_my_invitation($1) as org", [mine.rows[0].invitation_id]));
    expect(joined.rows[0].org).toBe(orgA);
    const biz = await probe(pool, invitee, (c) => c.query("select id from public.businesses"));
    expect(ids(biz)).toEqual([bizX]);
    const after = await probe(pool, invitee, (c) => c.query("select * from public.my_invitations()"));
    expect(after.rowCount).toBe(0);
  });

  it("sends an invitation to particular businesses in their name", async () => {
    const invitee = await createUser(pool, "Branded");
    const invId = await asUser(pool, ownerA, async (c) =>
      (await c.query("select public.create_invitation($1, $2, 'member', $3::uuid[]) as id", [orgA, invitee.email, [bizY, bizX]])).rows[0].id as string);
    const job = await pool.query("select business_id, payload from public.outbound_emails where kind = 'invitation' and related_id = $1", [invId]);
    expect(job.rows[0].business_id).toBe(bizY);
    expect(job.rows[0].payload.businesses).toEqual(["biz-y", "biz-x"]);
    const token = job.rows[0].payload.token as string;
    const anon = await pool.connect();
    try {
      await anon.query("begin; set local role anon");
      const preview = await anon.query("select * from public.invitation_preview($1)", [token]);
      expect(preview.rows[0].businesses).toEqual(["biz-y", "biz-x"]);
      const wrong = await anon.query("select * from public.invitation_preview($1)", ["0".repeat(64)]);
      expect(wrong.rowCount).toBe(0);
    } finally {
      await anon.query("rollback");
      anon.release();
    }
  });

  it("lets only the administrator rename any company", async () => {
    await expect(probe(pool, ownerA, (c) => c.query("select public.admin_rename_organisation($1, 'Renamed')", [orgB]))).rejects.toThrow(/Only an administrator/);
    await pool.query("insert into public.platform_admins (user_id) values ($1) on conflict do nothing", [admin.userId]);
    try {
      await asUser(pool, admin, (c) => c.query("select public.admin_rename_organisation($1, '  Renamed Co ')", [orgB]));
      const r = await pool.query("select name from public.organisations where id = $1", [orgB]);
      expect(r.rows[0].name).toBe("Renamed Co");
    } finally {
      await pool.query("delete from public.platform_admins where user_id = $1", [admin.userId]);
    }
  });

  it("refuses invitations from people without members.manage", async () => {
    await expect(
      probe(pool, member, (c) => c.query("select public.create_invitation($1, 'x@example.test', 'viewer')", [orgA])),
    ).rejects.toThrow(/not allowed/);
  });

  it("refuses grants on another tenant's business", async () => {
    await expect(
      probe(pool, ownerA, (c) =>
        c.query("select public.create_invitation($1, 'y@example.test', 'assistant', '{}', $2::jsonb)", [
          orgA,
          JSON.stringify([{ resource_type: "business", resource_id: bizB, permissions: ["business.view"] }]),
        ]),
      ),
    ).rejects.toThrow(/another organisation/);
  });
});

describe("audit trail", () => {
  it("records business creation with the acting user", async () => {
    const r = await pool.query(
      "select actor_id, actor_type from public.audit_events where action = 'businesses.insert' and target_id = $1",
      [bizX],
    );
    expect(r.rows[0]).toEqual({ actor_id: ownerA.userId, actor_type: "user" });
  });

  it("is append-only, even for the database owner", async () => {
    await expect(pool.query("update public.audit_events set action = 'x'")).rejects.toThrow(/append-only/);
    await expect(pool.query("delete from public.audit_events")).rejects.toThrow(/append-only/);
  });

  it("is readable only with audit.read", async () => {
    const own = await probe(pool, ownerA, (c) => c.query("select 1 from public.audit_events"));
    expect(own.rowCount).toBeGreaterThan(0);
    const mem = await probe(pool, member, (c) => c.query("select 1 from public.audit_events"));
    expect(mem.rowCount).toBe(0);
  });
});

describe("agenda", () => {
  it("keeps personal action items private to their creator", async () => {
    await asUser(pool, ownerA, (c) =>
      c.query("insert into public.action_items (org_id, title) values ($1, 'Call the Safaricom team')", [orgA]),
    );
    const own = await probe(pool, ownerA, (c) => c.query("select 1 from public.action_items where business_id is null"));
    expect(own.rowCount).toBe(1);
    const adminView = await probe(pool, admin, (c) => c.query("select 1 from public.action_items where business_id is null"));
    expect(adminView.rowCount).toBe(0);
  });
});

describe("plan limits", () => {
  it("stops a Starter organisation creating a second business", async () => {
    const solo = await createUser(pool, "Solo");
    const org = await createOrg(pool, solo, "solo-org", "executive_starter");
    await createBusiness(pool, solo, org, "first");
    await expect(createBusiness(pool, solo, org, "second")).rejects.toThrow(/plan limit/);
  });
});

describe("worker role", () => {
  it("cannot read tenant tables but can record invitation delivery", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local role doage_worker");
      await expect(c.query("select 1 from public.businesses")).rejects.toThrow(/permission denied/);
      await c.query("rollback");
      await c.query("begin");
      await c.query("set local role doage_worker");
      const inv = await pool.query("select id from public.invitations limit 1");
      await c.query("select app.record_invitation_delivery($1, true, null)", [inv.rows[0].id]);
      await c.query("commit");
      const after = await pool.query("select delivery_status from public.invitations where id = $1", [inv.rows[0].id]);
      expect(after.rows[0].delivery_status).toBe("sent");
    } finally {
      await c.query("rollback").catch(() => {});
      c.release();
    }
  });
});
