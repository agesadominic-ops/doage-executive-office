"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { explain, fail, str } from "@/lib/actions";
import { ORG_COOKIE } from "@/lib/context";
import { createClient } from "@/lib/supabase/server";

export async function acceptInvitation(form: FormData) {
  const token = str(form, "token");
  const back = `/invite/${encodeURIComponent(token)}`;
  if (!/^[0-9a-f]{64}$/.test(token)) fail(back, "This invitation link is not valid.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invitation", { p_token: token });
  if (error) fail(back, explain(error));
  (await cookies()).set(ORG_COOKIE, data as string, { httpOnly: true, sameSite: "lax", secure: true, path: "/" });
  redirect("/today");
}
