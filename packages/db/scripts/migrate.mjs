// Applies SQL migrations in order, once each, then installs the graphile-worker schema.
// Usage: DATABASE_URL=postgres://... node scripts/migrate.mjs [--with-test-shim]
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { runMigrations } from "graphile-worker";

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, "..", "migrations");

export async function migrate(connectionString, { withTestShim = false, log = console.log } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL is required");
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    if (withTestShim) {
      await client.query(await readFile(path.join(here, "..", "tests", "supabase_shim.sql"), "utf8"));
    }
    // graphile-worker first, because workflow functions enqueue jobs.
    await runMigrations({ connectionString, logger: undefined });
    await client.query(`create table if not exists public.schema_migrations (
      name text primary key, applied_at timestamptz not null default now())`);
    await client.query("alter table public.schema_migrations enable row level security");
    const applied = new Set((await client.query("select name from public.schema_migrations")).rows.map((r) => r.name));
    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(path.join(migrationsDir, file), "utf8");
      await client.query("begin");
      try {
        await client.query(sql);
        await client.query("insert into public.schema_migrations (name) values ($1)", [file]);
        await client.query("commit");
        log(`applied ${file}`);
      } catch (err) {
        await client.query("rollback");
        throw new Error(`migration ${file} failed: ${err.message}`);
      }
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  migrate(process.env.DATABASE_URL, { withTestShim: process.argv.includes("--with-test-shim") }).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
