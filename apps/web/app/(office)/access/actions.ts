"use server";

import { revalidatePath } from "next/cache";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { FEATURES, requireOffice } from "@/lib/context";

export async function requestAccess(form: FormData) {
  const office = await requireOffice();
  const feature = str(form, "feature");
  const to = `/access?feature=${encodeURIComponent(feature)}`;
  if (!FEATURES.some((f) => f.key === feature)) fail("/today", "That feature was not found.");
  const { error } = await office.supabase.rpc("request_feature", { p_org: office.org.id, p_feature: feature, p_note: optional(form, "note") });
  if (error) fail(to, explain(error));
  revalidatePath("/access");
  done(to, "Request sent. You'll get an alert when it's answered.");
}

export async function decideRequest(form: FormData) {
  const office = await requireOffice();
  const { error } = await office.supabase.rpc("decide_feature_request", { p_request: str(form, "id"), p_approve: str(form, "approve") === "1" });
  if (error) fail("/settings/team", explain(error));
  revalidatePath("/settings/team");
  done("/settings/team", str(form, "approve") === "1" ? "Access granted." : "Request declined.");
}
