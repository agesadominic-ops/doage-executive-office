"use server";

import { redirect } from "next/navigation";
import { fail, str } from "@/lib/actions";
import { createClient } from "@/lib/supabase/server";

function safeNext(next: string) {
  return next.startsWith("/") && !next.startsWith("//") ? next : "/today";
}

export async function verifyTotp(form: FormData) {
  const factorId = str(form, "factor_id");
  const code = str(form, "code").replace(/\s/g, "");
  const next = safeNext(str(form, "next"));
  if (!/^\d{6}$/.test(code)) fail(`/mfa?next=${encodeURIComponent(next)}`, "Enter the 6-digit code from your authenticator app.");
  const supabase = await createClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) fail(`/mfa?next=${encodeURIComponent(next)}`, "That code did not match. Check your authenticator app's time and try again.");
  redirect(next);
}
