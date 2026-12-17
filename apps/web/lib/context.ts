import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isRoleKey, ROLES, type Permission, type RoleKey } from "@doage/core";
import { createClient } from "@/lib/supabase/server";

export const ORG_COOKIE = "doage_org";

/** Private features, hidden from invited people unless they are given access (migration 0033). */
export const FEATURES = [
  { key: "committee", label: "AI Executive Committee and Decision Room" },
  { key: "agents", label: "AI management team" },
  { key: "radar", label: "Opportunity Radar" },
  { key: "financials", label: "Business financials" },
] as const;
export type Feature = (typeof FEATURES)[number]["key"];
export const BUSINESS_COOKIE = "doage_business";

export type Business = { id: string; name: string; slug: string; sector: string | null; status: string; focus_areas: string[]; settings?: { logo_url?: string | null } | null };
export type Organisation = {
  id: string;
  name: string;
  slug: string;
  data_region: string;
  branding: { product_name?: string; logo_url?: string | null };
  settings: { require_mfa?: boolean; timezone?: string };
  plan_id: string | null;
};

type MembershipRow = {
  id: string;
  org_id: string;
  title: string | null;
  roles: { key: string; requires_mfa: boolean } | null;
  organisations: { name: string } | null;
};

/** The signed-in user, validated against Supabase Auth, plus their MFA state. */
export const getSession = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const methods = (aal?.currentAuthenticationMethods ?? []) as Array<{ method: string; timestamp: number } | string>;
  const lastMfaAt = methods
    .filter((m): m is { method: string; timestamp: number } => typeof m === "object" && m.method === "totp")
    .reduce<number | null>((latest, m) => (latest === null || m.timestamp > latest ? m.timestamp : latest), null);
  return {
    supabase,
    user: { id: data.user.id, email: data.user.email ?? "" },
    aal: (aal?.currentLevel ?? "aal1") as "aal1" | "aal2",
    hasMfaFactor: aal?.nextLevel === "aal2",
    lastMfaAt,
  };
});

/**
 * Everything a page in the office needs: user, organisation, role, permissions and businesses.
 * Redirects to sign-in, onboarding or MFA when the user is not ready.
 */
export const requireOffice = cache(async () => {
  const session = await getSession();
  if (!session) redirect("/login");
  const { supabase, user } = session;

  const { data: memberships, error } = await supabase
    .from("memberships")
    .select("id, org_id, title, roles(key, requires_mfa), organisations(name)")
    .eq("user_id", user.id)
    .eq("status", "active")
    .order("created_at")
    .returns<MembershipRow[]>();
  if (error) throw new Error(`Could not load memberships: ${error.message}`);
  if (!memberships || memberships.length === 0) redirect("/onboarding");

  const store = await cookies();
  const preferred = store.get(ORG_COOKIE)?.value;
  const membership = memberships.find((m) => m.org_id === preferred) ?? memberships[0]!;
  const roleKey = membership.roles?.key;
  if (!isRoleKey(roleKey)) throw new Error("Membership has an unknown role");

  if (membership.roles?.requires_mfa && session.aal !== "aal2") {
    redirect(session.hasMfaFactor ? "/mfa" : "/mfa?enrol=1");
  }

  const [{ data: org, error: orgError }, { data: businesses, error: bizError }, { data: profile }, { data: featureRows }] = await Promise.all([
    supabase.from("organisations").select("id, name, slug, data_region, branding, settings, plan_id").eq("id", membership.org_id).single<Organisation>(),
    supabase.from("businesses").select("id, name, slug, sector, status, focus_areas, settings").eq("org_id", membership.org_id).neq("status", "archived").order("name").returns<Business[]>(),
    supabase.from("profiles").select("full_name, timezone").eq("id", user.id).single<{ full_name: string | null; timezone: string }>(),
    supabase.from("member_features").select("feature").eq("membership_id", membership.id).returns<{ feature: Feature }[]>(),
  ]);
  if (orgError || !org) throw new Error(`Could not load organisation: ${orgError?.message ?? "not found"}`);
  if (bizError) throw new Error(`Could not load businesses: ${bizError.message}`);

  const selectedSlug = store.get(BUSINESS_COOKIE)?.value;
  const selectedBusiness = (businesses ?? []).find((b) => b.slug === selectedSlug) ?? null;
  const permissions = new Set<Permission>(ROLES[roleKey].permissions);
  // Owners and executives always have the private features; others only what they were given.
  const allFeatures = permissions.has("org.owner") || permissions.has("decisions.approve");
  const features = new Set<Feature>(allFeatures ? FEATURES.map((f) => f.key) : (featureRows ?? []).map((r) => r.feature));

  return {
    ...session,
    org,
    membership: { id: membership.id, title: membership.title, role: roleKey as RoleKey },
    otherOrganisations: memberships.filter((m) => m.org_id !== membership.org_id).map((m) => m.org_id),
    /** Every organisation the user belongs to (names are hidden by RLS until MFA where the role needs it). */
    organisations: memberships.map((m) => ({ id: m.org_id, name: m.organisations?.name ?? "Organisation" })),
    profile: { fullName: profile?.full_name || user.email, timezone: profile?.timezone || org.settings.timezone || "Africa/Nairobi" },
    permissions,
    can: (p: Permission) => permissions.has(p),
    has: (f: Feature) => features.has(f),
    businesses: businesses ?? [],
    selectedBusiness,
  };
});

export type Office = Awaited<ReturnType<typeof requireOffice>>;

/** True when the user verified their authenticator in the last `minutes`. */
export function isMfaFresh(office: Office, minutes = 10) {
  return office.lastMfaAt !== null && Date.now() / 1000 - office.lastMfaAt < minutes * 60;
}

/** Redirects to a fresh MFA check unless the user verified TOTP in the last `minutes`. */
export async function requireRecentMfa(office: Office, returnTo: string, minutes = 10) {
  const fresh = office.lastMfaAt !== null && Date.now() / 1000 - office.lastMfaAt < minutes * 60;
  if (!fresh) redirect(`/mfa?stepup=1&next=${encodeURIComponent(returnTo)}`);
}

export function requireFeature(office: Office, feature: Feature) {
  if (!office.has(feature)) redirect(`/today?error=${encodeURIComponent("That part of the office has not been shared with you.")}`);
}

export function requirePermission(office: Office, permission: Permission, returnTo = "/today") {
  if (!office.can(permission)) redirect(`${returnTo}?error=${encodeURIComponent("You do not have permission to do that.")}`);
}
