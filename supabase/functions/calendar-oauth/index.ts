// Supabase Edge Function: signs a person in to Google Calendar or Microsoft Outlook so the app can read their busy
// times and send invitations from their calendar. Deployed with JWT checks off: the browser arrives here from the
// app (start) and from Google or Microsoft (callback); a one-time state made by public.start_calendar_connection
// ties both to the signed-in person. Only the refresh token is kept, in Supabase Vault.
//
// Secrets (Edge Function secrets, never in code): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, MICROSOFT_CLIENT_ID,
// MICROSOFT_CLIENT_SECRET, and APP_URL. Redirect address to register with both:
//   https://<project>.supabase.co/functions/v1/calendar-oauth/callback
import postgres from "npm:postgres@3.4.7";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });
const APP_URL = (Deno.env.get("APP_URL") ?? "https://doage-executive-office.vercel.app").replace(/\/$/, "");
const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
const REDIRECT = `${SUPABASE_URL}/functions/v1/calendar-oauth/callback`;
const BACK = `${APP_URL}/settings/calendars`;

type Provider = "google" | "microsoft";

const PROVIDERS: Record<Provider, { name: string; id: string; secret: string; auth: string; token: string; scope: string; extra: Record<string, string> }> = {
  google: {
    name: "Google",
    id: "GOOGLE_CLIENT_ID",
    secret: "GOOGLE_CLIENT_SECRET",
    auth: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scope: "openid email https://www.googleapis.com/auth/calendar.events",
    extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
  },
  microsoft: {
    name: "Microsoft",
    id: "MICROSOFT_CLIENT_ID",
    secret: "MICROSOFT_CLIENT_SECRET",
    auth: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scope: "openid email offline_access User.Read Calendars.ReadWrite",
    extra: { prompt: "select_account", response_mode: "query" },
  },
};

function back(params: Record<string, string>) {
  return Response.redirect(`${BACK}?${new URLSearchParams(params)}`, 303);
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const part = jwt.split(".")[1] ?? "";
  const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
  return JSON.parse(json);
}

async function accountEmail(provider: Provider, tokens: { access_token: string; id_token?: string }) {
  // The id_token came straight from the provider's token endpoint over TLS, so its claims can be read as is.
  if (tokens.id_token) {
    const claims = decodeJwtPayload(tokens.id_token);
    const email = (claims.email ?? claims.preferred_username) as string | undefined;
    if (email && email.includes("@")) return email;
  }
  if (provider === "microsoft") {
    const me = await fetch("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName", { headers: { Authorization: `Bearer ${tokens.access_token}` } });
    if (me.ok) {
      const j = await me.json();
      return (j.mail ?? j.userPrincipalName) as string;
    }
  }
  return "";
}

async function start(url: URL) {
  const state = url.searchParams.get("state") ?? "";
  const [row] = await sql`select app.calendar_oauth_state(${state}) as provider`;
  const provider = row?.provider as Provider | null;
  if (!provider) return back({ error: "That sign-in link has expired. Try again." });
  const p = PROVIDERS[provider];
  const clientId = Deno.env.get(p.id);
  if (!clientId || !Deno.env.get(p.secret)) {
    return back({ error: `${p.name} calendar connection is not set up yet. The administrator needs to add the ${p.name} keys first.` });
  }
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: "code", scope: p.scope, state, ...p.extra });
  return Response.redirect(`${p.auth}?${q}`, 302);
}

async function callback(url: URL) {
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  const [row] = await sql`select app.calendar_oauth_state(${state}) as provider`;
  const provider = row?.provider as Provider | null;
  if (!provider) return back({ error: "That sign-in link has expired. Try again." });
  const p = PROVIDERS[provider];
  if (!code) {
    const denied = url.searchParams.get("error") === "access_denied";
    return back({ error: denied ? `${p.name} access was not granted, so nothing was connected.` : `${p.name} did not finish the sign-in. Try again.` });
  }
  const res = await fetch(p.token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get(p.id) ?? "",
      client_secret: Deno.env.get(p.secret) ?? "",
      code,
      grant_type: "authorization_code",
      redirect_uri: REDIRECT,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    console.error("token exchange failed", provider, res.status, (await res.text()).slice(0, 300));
    return back({ error: `${p.name} did not accept the sign-in. Try again.` });
  }
  const tokens = await res.json();
  const email = await accountEmail(provider, tokens);
  try {
    await sql`select app.finish_calendar_connection(${state}, ${email}, ${tokens.refresh_token ?? ""})`;
  } catch (err) {
    const message = (err as { code?: string; message?: string }).code === "22023" ? (err as Error).message : "The calendar could not be connected. Try again.";
    return back({ error: message });
  }
  return back({ notice: `${p.name} calendar connected (${email}). Busy times appear within a minute or two.` });
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
  const url = new URL(req.url);
  try {
    if (url.pathname.endsWith("/start")) return await start(url);
    if (url.pathname.endsWith("/callback")) return await callback(url);
  } catch (err) {
    console.error("calendar-oauth", (err as Error).message);
    return back({ error: "Something went wrong while connecting the calendar. Try again." });
  }
  return new Response("Not found", { status: 404 });
});
