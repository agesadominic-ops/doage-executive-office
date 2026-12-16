import pg from "pg";
// @ts-expect-error plain ESM script without type declarations
import { migrate } from "../scripts/migrate.mjs";

// Creates a fresh database, applies the Supabase test shim and every migration.
export default async function setup() {
  const admin = process.env.TEST_ADMIN_DATABASE_URL ?? "postgres://postgres@localhost:54329/postgres";
  const dbName = process.env.TEST_DATABASE_NAME ?? "doage_rls_test";
  const client = new pg.Client({ connectionString: admin });
  await client.connect();
  await client.query(`drop database if exists ${dbName} with (force)`);
  await client.query(`create database ${dbName}`);
  await client.end();
  const url = new URL(admin);
  url.pathname = `/${dbName}`;
  process.env.TEST_DATABASE_URL = url.toString();
  await migrate(url.toString(), { withTestShim: true, log: () => {} });
}
