// Supabase Edge Function: hands a file to the scheduled review, so photos and documents can be read: a file
// attached to a Decision Room request (public.decision_files) or an uploaded strategy document
// (public.strategy_documents, with "kind": "strategy"). Served only to a caller holding the shared review token.
import postgres from "npm:postgres@3.4.7";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false });
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function authorised(req: Request) {
  const token = req.headers.get("x-sync-token") ?? "";
  if (!token) return false;
  const [row] = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'mail_sync_token'`;
  return Boolean(row) && row.decrypted_secret === token;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await authorised(req))) return new Response("Forbidden", { status: 403 });
  const { id, kind } = await req.json().catch(() => ({ id: null, kind: null }));
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return new Response("Bad request", { status: 400 });
  const strategy = kind === "strategy";
  const [file] = strategy
    ? await sql`select storage_path, mime from public.strategy_documents where id = ${id} and storage_path is not null`
    : await sql`select storage_path, mime from public.decision_files where id = ${id}`;
  if (!file) return new Response("Not found", { status: 404 });
  const path = String(file.storage_path).split("/").map(encodeURIComponent).join("/");
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${strategy ? "strategy-docs" : "decision-files"}/${path}`, { headers: { Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY } });
  if (!res.ok) return new Response("File missing", { status: 404 });
  return new Response(res.body, { headers: { "Content-Type": String(file.mime ?? "application/octet-stream"), "Cache-Control": "no-store" } });
});
