import pg from "pg";

export type Session = { userId: string; email: string; aal?: "aal1" | "aal2" };

export function connect() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL not set by global setup");
  return new pg.Pool({ connectionString: url, max: 4 });
}

/** Runs fn inside a transaction as a Supabase "authenticated" user with the given JWT claims. */
export async function asUser<T>(pool: pg.Pool, s: Session, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: s.userId, email: s.email, role: "authenticated", aal: s.aal ?? "aal2" }),
    ]);
    await c.query("set local role authenticated");
    const result = await fn(c);
    await c.query("commit");
    return result;
  } catch (err) {
    await c.query("rollback").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

/** Same as asUser but always rolls back, for probing what a user could do. */
export async function probe<T>(pool: pg.Pool, s: Session, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: s.userId, email: s.email, role: "authenticated", aal: s.aal ?? "aal2" }),
    ]);
    await c.query("set local role authenticated");
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => {});
    c.release();
  }
}

let counter = 0;
export async function createUser(pool: pg.Pool, name: string): Promise<Session> {
  counter += 1;
  const email = `${name.toLowerCase()}.${Date.now()}.${counter}@example.test`;
  const r = await pool.query(
    "insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id",
    [email, { full_name: name }],
  );
  return { userId: r.rows[0].id, email };
}

export async function createOrg(pool: pg.Pool, owner: Session, slug: string, plan = "internal_unlimited") {
  const orgId = await asUser(pool, owner, async (c) => {
    const r = await c.query("select public.create_organisation($1, $2) as id", [slug, slug]);
    return r.rows[0].id as string;
  });
  // New sign-ups wait for approval (0035); tests start from an approved company.
  await pool.query("update public.organisations set plan_id = (select id from public.plans where key = $2), status = 'active' where id = $1", [orgId, plan]);
  return orgId;
}

export async function addMember(pool: pg.Pool, orgId: string, user: Session, roleKey: string) {
  const r = await pool.query(
    `insert into public.memberships (org_id, user_id, role_id)
     values ($1, $2, (select id from public.roles where org_id is null and key = $3)) returning id`,
    [orgId, user.userId, roleKey],
  );
  return r.rows[0].id as string;
}

export async function createBusiness(pool: pg.Pool, owner: Session, orgId: string, slug: string) {
  return asUser(pool, owner, async (c) => {
    const r = await c.query("insert into public.businesses (org_id, name, slug) values ($1, $2, $3) returning id", [orgId, slug, slug]);
    return r.rows[0].id as string;
  });
}

/** Gives someone one of the private features (committee, agents, radar, financials). */
export async function grantFeature(pool: pg.Pool, orgId: string, user: Session, feature: string) {
  await pool.query(
    "insert into public.member_features (membership_id, org_id, feature) select id, org_id, $3 from public.memberships where org_id = $1 and user_id = $2 on conflict do nothing",
    [orgId, user.userId, feature],
  );
}
