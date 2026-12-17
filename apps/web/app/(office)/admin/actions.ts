"use server";

import { revalidatePath } from "next/cache";
import { done, explain, fail, str } from "@/lib/actions";
import { FEATURES, requireOffice } from "@/lib/context";

export async function reviewOrganisation(form: FormData) {
  const office = await requireOffice();
  if (!office.platformAdmin) fail("/today", "Only an administrator can do that.");
  const status = str(form, "status");
  const chosen = FEATURES.map((f) => f.key).filter((k) => form.get(`f_${k}`) === "on");
  const features = chosen.length === FEATURES.length ? null : chosen;
  const { error } = await office.supabase.rpc("admin_review_organisation", { p_org: str(form, "org_id"), p_status: status, p_features: features });
  if (error) fail("/admin", explain(error));
  revalidatePath("/admin");
  done("/admin", status === "active" ? "Saved. The company can use its office." : status === "declined" ? "Sign-up declined." : "Company paused.");
}
