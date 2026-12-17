// Supabase Edge Function: writes a compressed copy of a company's data to the private "backups" bucket.
// Woken by pg_cron on the 1st of each month (every active company) and when an owner asks for a backup
// (app.request_backup_run). The file is JSON: one list of rows per table, gzip-compressed.
import postgres from "npm:postgres@3.4.7";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });
const BASE = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const storageHeaders = { apikey: KEY, Authorization: `Bearer ${KEY}` };

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function authorised(req: Request) {
  const token = req.headers.get("x-sync-token") ?? "";
  if (!token) return false;
  const [row] = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'mail_sync_token'`;
  return Boolean(row) && row.decrypted_secret === token;
}

async function gzip(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function backupOrg(org: string, kind: "monthly" | "manual", by: string | null) {
  const tables = await sql<{ table_name: string; skip_columns: string[] }[]>`select * from app.backup_tables()`;
  const [orgRow] = await sql`select to_jsonb(o) as row from public.organisations o where o.id = ${org}`;
  if (!orgRow) return null;
  const [people] = await sql`select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'email', p.email, 'timezone', p.timezone)), '[]')::text as j
    from public.profiles p where p.id in (select m.user_id from public.memberships m where m.org_id = ${org})`;
  const parts: string[] = [];
  let rowsTotal = 0;
  for (const t of tables) {
    const [r] = await sql.unsafe(
      `select coalesce(jsonb_agg(to_jsonb(x) - $2::text[]), '[]'::jsonb)::text as j, count(*)::int as n from public.${quoteIdent(t.table_name)} x where x.org_id = $1`,
      [org, t.skip_columns],
    );
    parts.push(`${JSON.stringify(t.table_name)}:${r.j}`);
    rowsTotal += r.n;
  }
  const now = new Date();
  const json = `{"format":"doage-executive-office-backup","version":1,"made_at":${JSON.stringify(now.toISOString())},"kind":${JSON.stringify(kind)},` +
    `"organisation":${JSON.stringify(orgRow.row)},"people":${people.j},"tables":{${parts.join(",")}}}`;
  const file = await gzip(json);
  const stamp = now.toISOString().slice(0, 16).replace("T", "-").replace(":", "");
  const path = kind === "monthly" ? `${org}/${now.toISOString().slice(0, 7)}-monthly.json.gz` : `${org}/${stamp}-on-request.json.gz`;
  const res = await fetch(`${BASE}/storage/v1/object/backups/${path}`, {
    method: "POST", headers: { ...storageHeaders, "Content-Type": "application/gzip", "x-upsert": "true" }, body: file,
  });
  if (!res.ok) throw new Error(`Upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  await sql`select app.record_backup(${org}, ${path}, ${file.length}, ${tables.length}, ${rowsTotal}, ${kind}, ${by})`;
  return { org, path, bytes: file.length, rows: rowsTotal };
}

async function clearExpired() {
  const old = await sql<{ id: string; path: string }[]>`select * from app.expired_backups()`;
  if (!old.length) return 0;
  const res = await fetch(`${BASE}/storage/v1/object/backups`, {
    method: "DELETE", headers: { ...storageHeaders, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: old.map((o) => o.path) }),
  });
  if (!res.ok) return 0;
  for (const o of old) await sql`select app.forget_backup(${o.id})`;
  return old.length;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await authorised(req))) return new Response("Forbidden", { status: 403 });
  const body = await req.json().catch(() => ({})) as { org_id?: string; by?: string; kind?: string };
  const org = body.org_id && UUID.test(body.org_id) ? body.org_id : null;
  const by = body.by && UUID.test(body.by) ? body.by : null;
  const orgs = org ? [org] : (await sql<{ id: string }[]>`select id from public.organisations where status = 'active'`).map((o) => o.id);
  const done = [];
  const failed = [];
  for (const id of orgs) {
    try {
      done.push(await backupOrg(id, org ? "manual" : "monthly", by));
    } catch (err) {
      failed.push({ org: id, error: (err as Error).message });
    }
  }
  const removed = await clearExpired();
  return Response.json({ done: done.filter(Boolean), failed, removed });
});
