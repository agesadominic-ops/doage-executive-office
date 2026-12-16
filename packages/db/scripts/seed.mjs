// Seeds the first tenant: DOAGE Holdings and its four businesses.
// Idempotent. The owner is linked by email once they have signed up:
//   DATABASE_URL=... DOAGE_OWNER_EMAIL=you@example.com node scripts/seed.mjs
import { fileURLToPath } from "node:url";
import pg from "pg";

export const DOAGE_BUSINESSES = [
  {
    slug: "doage-advisory",
    name: "DOAGE Holdings / DOAGE Advisory",
    sector: "Advisory and investment",
    focus: ["Advisory engagements", "Strategic partnerships", "Client pipeline", "Investor relationships", "Consulting projects", "Financial performance"],
  },
  {
    slug: "prova-help",
    name: "Prova Help",
    sector: "Emergency assistance and protection",
    focus: ["NCBA commercialisation", "Safaricom pilot", "Sales and distribution", "Partnerships", "Operations", "Customer success", "Financial performance"],
  },
  {
    slug: "devicera",
    name: "Devicera",
    sector: "Device economy",
    focus: ["Device financing and protection", "Samsung partnership development", "Distribution partnerships", "Product development", "Commercial pipeline"],
  },
  {
    slug: "stirup-dms",
    name: "StirUp DMS",
    sector: "SaaS",
    focus: ["SaaS product development", "Product delivery", "Customer acquisition", "Technology operations", "Revenue and subscriptions"],
  },
];

export async function seed(connectionString, { ownerEmail, log = console.log } = {}) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("begin");
    const plan = await client.query("select id from public.plans where key = 'internal_unlimited'");
    const org = await client.query(
      `insert into public.organisations (name, slug, plan_id, branding)
       values ('DOAGE Holdings Ltd', 'doage-holdings', $1, $2)
       on conflict (slug) do update set plan_id = excluded.plan_id
       returning id`,
      [plan.rows[0].id, { product_name: "DOAGE Executive Office", logo_url: null }],
    );
    const orgId = org.rows[0].id;
    for (const b of DOAGE_BUSINESSES) {
      await client.query(
        `insert into public.businesses (org_id, name, slug, sector, focus_areas)
         values ($1, $2, $3, $4, $5)
         on conflict (org_id, slug) do nothing`,
        [orgId, b.name, b.slug, b.sector, b.focus],
      );
    }
    if (ownerEmail) {
      const user = await client.query("select id from auth.users where lower(email) = lower($1)", [ownerEmail]);
      if (user.rowCount === 0) {
        log(`No user with email ${ownerEmail} yet: sign up first, then run the seed again.`);
      } else {
        await client.query(
          `insert into public.memberships (org_id, user_id, role_id, title)
           values ($1, $2, (select id from public.roles where org_id is null and key = 'owner'), 'Group Chief Executive')
           on conflict (org_id, user_id) do nothing`,
          [orgId, user.rows[0].id],
        );
        log(`Linked ${ownerEmail} as owner of DOAGE Holdings.`);
      }
    }
    await client.query("commit");
    log(`Seeded DOAGE Holdings (${orgId}) with ${DOAGE_BUSINESSES.length} businesses.`);
    return orgId;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  seed(process.env.DATABASE_URL, { ownerEmail: process.env.DOAGE_OWNER_EMAIL }).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
