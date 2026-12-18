"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { slugify } from "@doage/core";
import { explain, fail, str } from "@/lib/actions";
import { ORG_COOKIE } from "@/lib/context";
import { createClient } from "@/lib/supabase/server";

export async function createOrganisation(form: FormData) {
  const name = str(form, "name");
  const slug = slugify(str(form, "slug") || name);
  if (name.length < 2 || !slug) fail("/onboarding", "Enter an organisation name of at least 2 characters.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_organisation", { p_name: name, p_slug: slug });
  if (error) fail("/onboarding", explain(error));
  (await cookies()).set(ORG_COOKIE, data as string, { httpOnly: true, sameSite: "lax", secure: true, path: "/" });
  redirect("/today");
}

/** Joins a company the signed-in person was invited to, by the invitation's id. */
export async function acceptMyInvitation(form: FormData) {
  const id = str(form, "invitation");
  const back = str(form, "back") || "/onboarding";
  const safeBack = back.startsWith("/") && !back.startsWith("//") ? back : "/onboarding";
  if (!/^[0-9a-f-]{36}$/.test(id)) fail(safeBack, "This invitation is not valid.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_my_invitation", { p_invitation: id });
  if (error) fail(safeBack, explain(error));
  (await cookies()).set(ORG_COOKIE, data as string, { httpOnly: true, sameSite: "lax", secure: true, path: "/" });
  redirect("/today");
}
