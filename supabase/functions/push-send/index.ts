// Supabase Edge Function: delivers alerts as phone and desktop notifications (Web Push, RFC 8291 / 8292).
// Woken by app.request_push_send when alerts are raised for someone with a signed-up device.
// The VAPID keys are made on the first run and kept in Supabase Vault; the public half is read by the web app
// through public.push_public_key(). No outside service or key is needed.
import postgres from "npm:postgres@3.4.7";
import {
  ApplicationServer,
  exportApplicationServerKey,
  exportVapidKeys,
  generateVapidKeys,
  importVapidKeys,
  PushMessageError,
  Urgency,
} from "jsr:@negrel/webpush@0.5.0";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });
const APP_URL = (Deno.env.get("APP_URL") ?? "https://doage-executive-office.vercel.app").replace(/\/$/, "");

type Due = { id: string; title: string; body: string | null; url: string; kind: string; subscriptions: { id: string; endpoint: string; p256dh: string; auth: string }[] };

async function authorised(req: Request) {
  const token = req.headers.get("x-sync-token") ?? "";
  if (!token) return false;
  const [row] = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'mail_sync_token'`;
  return Boolean(row) && row.decrypted_secret === token;
}

async function vapidKeys(): Promise<CryptoKeyPair> {
  const [row] = await sql`select decrypted_secret from vault.decrypted_secrets where name = 'vapid_keys'`;
  if (row) return importVapidKeys(JSON.parse(row.decrypted_secret));
  const keys = await generateVapidKeys({ extractable: true });
  const exported = JSON.stringify(await exportVapidKeys(keys));
  const publicKey = await exportApplicationServerKey(keys);
  await sql.begin(async (tx) => {
    await tx`select vault.create_secret(${exported}, 'vapid_keys', 'Web Push signing keys')`;
    await tx`select vault.create_secret(${publicKey}, 'vapid_public_key', 'Web Push public key')`;
  });
  return keys;
}

async function run() {
  const server = await ApplicationServer.new({ contactInformation: APP_URL, vapidKeys: await vapidKeys() });
  const [{ v }] = await sql`select app.pushes_due(100) as v`;
  const due = (v ?? []) as Due[];
  let sent = 0;
  for (const n of due) {
    const payload = JSON.stringify({ title: n.title, body: n.body ?? "", url: n.url, tag: `${n.kind}:${n.url}` });
    for (const s of n.subscriptions) {
      try {
        await server.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } })
          .pushTextMessage(payload, { urgency: n.kind === "matter" || n.kind === "booking" ? Urgency.High : Urgency.Normal, ttl: 86_400 });
        await sql`select app.push_result(${s.id}, false)`;
        sent++;
      } catch (err) {
        const gone = err instanceof PushMessageError && (err.isGone() || err.response.status === 404);
        if (gone) await sql`select app.push_result(${s.id}, true)`;
        else console.error("push failed", err instanceof PushMessageError ? err.toString() : (err as Error).message);
      }
    }
  }
  return { alerts: due.length, sent };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await authorised(req))) return new Response("Forbidden", { status: 403 });
  return Response.json(await run());
});
