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

const limit = (form: FormData, key: string) => {
  const v = str(form, key);
  if (v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : NaN;
};

/** Sets a company's limits on people, file storage and AI reviews a month. Empty means no limit. */
export async function saveLimits(form: FormData) {
  const office = await requireOffice();
  if (!office.platformAdmin) fail("/today", "Only an administrator can do that.");
  const [seats, storage, reviews] = ["seats", "storage_mb", "reviews_month"].map((k) => limit(form, k));
  if ([seats, storage, reviews].some((v) => Number.isNaN(v))) fail("/admin", "Limits must be whole numbers.");
  const { error } = await office.supabase.rpc("admin_set_limits", { p_org: str(form, "org_id"), p_seats: seats, p_storage_mb: storage, p_reviews_month: reviews });
  if (error) fail("/admin", explain(error));
  revalidatePath("/admin");
  done("/admin", "Limits saved.");
}

/** Renames any company. */
export async function renameOrganisation(form: FormData) {
  const office = await requireOffice();
  if (!office.platformAdmin) fail("/today", "Only an administrator can do that.");
  const { error } = await office.supabase.rpc("admin_rename_organisation", { p_org: str(form, "org_id"), p_name: str(form, "name") });
  if (error) fail("/admin", explain(error));
  revalidatePath("/", "layout");
  done("/admin", "Company renamed.");
}
