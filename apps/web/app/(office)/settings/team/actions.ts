"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assignableRoles, BUSINESS_GRANT_PERMISSIONS, isRoleKey } from "@doage/core";
import { done, explain, fail, str } from "@/lib/actions";
import { FEATURES, requireOffice, requirePermission, requireRecentMfa } from "@/lib/context";

const BACK = "/settings/team";

async function manager() {
  const office = await requireOffice();
  requirePermission(office, "members.manage", "/today");
  // Changing who can see what is sensitive: require a TOTP code from the last 10 minutes.
  await requireRecentMfa(office, BACK);
  return office;
}

export async function inviteMember(form: FormData) {
  const office = await manager();
  const role = str(form, "role");
  if (!isRoleKey(role) || !assignableRoles(office.membership.role).includes(role)) fail(BACK, "You cannot assign that role.");
  const email = z.string().email().safeParse(str(form, "email").toLowerCase());
  if (!email.success) fail(BACK, "Enter a valid email address.");
  const businessIds = form.getAll("business_ids").map(String).filter((id) => office.businesses.some((b) => b.id === id));
  // Grants: "view" or "edit" per business, for assistants who need access to one business only.
  const grants = office.businesses
    .map((b) => ({ b, level: str(form, `grant_${b.id}`) }))
    .filter(({ level }) => level === "view" || level === "edit")
    .map(({ b, level }) => ({ resource_type: "business", resource_id: b.id, permissions: level === "edit" ? [...BUSINESS_GRANT_PERMISSIONS] : ["business.view"] }));
  const { error } = await office.supabase.rpc("create_invitation", {
    p_org: office.org.id,
    p_email: email.data,
    p_role_key: role,
    p_business_ids: businessIds,
    p_grants: grants,
  });
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  done(BACK, `Invitation queued for ${email.data}. The email is sent in the background.`);
}

export async function revokeInvitation(form: FormData) {
  const office = await manager();
  const { error, count } = await office.supabase.from("invitations").update({ revoked_at: new Date().toISOString() }, { count: "exact" }).eq("id", str(form, "id")).is("accepted_at", null);
  if (error || count === 0) fail(BACK, error ? explain(error) : "That invitation could not be revoked.");
  revalidatePath(BACK);
  done(BACK, "Invitation revoked.");
}

export async function changeRole(form: FormData) {
  const office = await manager();
  const role = str(form, "role");
  if (!isRoleKey(role) || !assignableRoles(office.membership.role).includes(role)) fail(BACK, "You cannot assign that role.");
  const { data: roleRow } = await office.supabase.from("roles").select("id").is("org_id", null).eq("key", role).single();
  if (!roleRow) fail(BACK, "Unknown role.");
  const { error, count } = await office.supabase.from("memberships").update({ role_id: roleRow.id }, { count: "exact" }).eq("id", str(form, "membership_id")).eq("org_id", office.org.id);
  if (error || count === 0) fail(BACK, error ? explain(error) : "You cannot change that person's role.");
  revalidatePath(BACK);
  done(BACK, "Role changed.");
}

export async function setMemberStatus(form: FormData) {
  const office = await manager();
  const status = str(form, "status");
  if (status !== "active" && status !== "suspended") fail(BACK, "Unknown status.");
  const { error, count } = await office.supabase.from("memberships").update({ status }, { count: "exact" }).eq("id", str(form, "membership_id")).eq("org_id", office.org.id);
  if (error || count === 0) fail(BACK, error ? explain(error) : "You cannot change that person's access.");
  revalidatePath(BACK);
  done(BACK, status === "suspended" ? "Access suspended." : "Access restored.");
}

export async function removeMember(form: FormData) {
  const office = await manager();
  const { error, count } = await office.supabase.from("memberships").delete({ count: "exact" }).eq("id", str(form, "membership_id")).eq("org_id", office.org.id);
  if (error || count === 0) fail(BACK, error ? explain(error) : "You cannot remove that person.");
  revalidatePath(BACK);
  done(BACK, "Person removed from the organisation.");
}

export async function setBusinessAccess(form: FormData) {
  const office = await manager();
  const membershipId = str(form, "membership_id");
  const businessId = str(form, "business_id");
  const level = str(form, "level"); // none | member | view | edit
  if (!office.businesses.some((b) => b.id === businessId)) fail(BACK, "That business was not found.");
  const db = office.supabase;
  const removals = await Promise.all([
    db.from("business_members").delete().eq("membership_id", membershipId).eq("business_id", businessId),
    db.from("access_grants").delete().eq("grantee_membership_id", membershipId).eq("resource_type", "business").eq("resource_id", businessId),
  ]);
  const removalError = removals.find((r) => r.error)?.error;
  if (removalError) fail(BACK, explain(removalError));
  let error = null;
  if (level === "member") {
    ({ error } = await db.from("business_members").insert({ org_id: office.org.id, business_id: businessId, membership_id: membershipId }));
  } else if (level === "view" || level === "edit") {
    ({ error } = await db.from("access_grants").insert({
      org_id: office.org.id,
      grantee_membership_id: membershipId,
      resource_type: "business",
      resource_id: businessId,
      permissions: level === "edit" ? [...BUSINESS_GRANT_PERMISSIONS] : ["business.view"],
      created_by: office.user.id,
    }));
  } else if (level !== "none") {
    fail(BACK, "Unknown access level.");
  }
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  done(BACK, "Business access updated.");
}

export async function setMemberFeature(form: FormData) {
  const office = await manager();
  const membershipId = str(form, "membership_id");
  const feature = str(form, "feature");
  if (!FEATURES.some((f) => f.key === feature)) fail(BACK, "That feature was not found.");
  const on = str(form, "on") === "1";
  const { error } = await office.supabase.rpc("set_member_feature", { p_membership: membershipId, p_feature: feature, p_on: on });
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  const label = FEATURES.find((f) => f.key === feature)?.label ?? "That feature";
  done(BACK, on ? `${label} is now shared with them.` : `${label} is now hidden from them.`);
}
