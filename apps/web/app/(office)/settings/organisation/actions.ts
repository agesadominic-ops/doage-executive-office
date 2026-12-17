"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, str } from "@/lib/actions";
import { requireOffice, requirePermission } from "@/lib/context";
import { storeLogo } from "@/lib/logo-upload";

const BACK = "/settings/organisation";

export async function updateOrganisation(form: FormData) {
  const office = await requireOffice();
  requirePermission(office, "org.admin", BACK);
  const parsed = z
    .object({ name: z.string().min(2).max(120), timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz), "Choose a valid time zone") })
    .safeParse({ name: str(form, "name"), timezone: str(form, "timezone") });
  if (!parsed.success) fail(BACK, parsed.error.issues[0]?.message ?? "Check the form.");
  const { error } = await office.supabase
    .from("organisations")
    .update({ name: parsed.data.name, settings: { ...office.org.settings, timezone: parsed.data.timezone } })
    .eq("id", office.org.id);
  if (error) fail(BACK, explain(error));
  revalidatePath("/", "layout");
  done(BACK, "Organisation updated.");
}

export async function updateProfile(form: FormData) {
  const office = await requireOffice();
  const parsed = z
    .object({ full_name: z.string().min(2).max(120), timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz), "Choose a valid time zone") })
    .safeParse({ full_name: str(form, "full_name"), timezone: str(form, "timezone") });
  if (!parsed.success) fail(BACK, parsed.error.issues[0]?.message ?? "Check the form.");
  const { error } = await office.supabase.from("profiles").update(parsed.data).eq("id", office.user.id);
  if (error) fail(BACK, explain(error));
  revalidatePath("/", "layout");
  done(BACK, "Your profile was updated.");
}

export async function uploadOrgLogo(form: FormData) {
  const office = await requireOffice();
  requirePermission(office, "org.admin", BACK);
  const stored = await storeLogo(office, form, { kind: "org" });
  if ("error" in stored) fail(BACK, stored.error);
  const { error } = await office.supabase.from("organisations").update({ branding: { ...office.org.branding, logo_url: stored.url } }).eq("id", office.org.id);
  if (error) fail(BACK, explain(error));
  revalidatePath("/", "layout");
  done(BACK, "Logo updated. It now shows in the app, on booking pages and in emails.");
}

export async function removeOrgLogo() {
  const office = await requireOffice();
  requirePermission(office, "org.admin", BACK);
  const { error } = await office.supabase.from("organisations").update({ branding: { ...office.org.branding, logo_url: null } }).eq("id", office.org.id);
  if (error) fail(BACK, explain(error));
  revalidatePath("/", "layout");
  done(BACK, "Logo removed.");
}
