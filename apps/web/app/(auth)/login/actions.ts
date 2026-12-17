"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { env, oauthProviders } from "@/lib/env";
import { fail, str } from "@/lib/actions";
import { createClient } from "@/lib/supabase/server";

const credentials = z.object({ email: z.string().email(), password: z.string().min(12, "Use at least 12 characters.") });

function safeNext(next: string) {
  return next.startsWith("/") && !next.startsWith("//") ? next : "/today";
}

export async function signIn(form: FormData) {
  const next = safeNext(str(form, "next"));
  const parsed = credentials.safeParse({ email: str(form, "email"), password: String(form.get("password") ?? "") });
  if (!parsed.success) fail("/login", "Enter your email and password.");
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) fail(`/login?next=${encodeURIComponent(next)}`, "Email or password is not correct.");
  redirect(next);
}

export async function signUp(form: FormData) {
  const parsed = credentials.extend({ full_name: z.string().min(2) }).safeParse({
    email: str(form, "email"),
    password: String(form.get("password") ?? ""),
    full_name: str(form, "full_name"),
  });
  if (!parsed.success) fail("/login?mode=signup", parsed.error.issues[0]?.message ?? "Check the form.");
  const next = safeNext(str(form, "next") || "/onboarding");
  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { full_name: parsed.data.full_name }, emailRedirectTo: `${env().NEXT_PUBLIC_APP_URL}/auth/callback?next=${encodeURIComponent(next === "/today" ? "/onboarding" : next)}` },
  });
  if (error) fail("/login?mode=signup", error.message);
  redirect("/login?notice=" + encodeURIComponent("Check your email to confirm your address, then sign in."));
}

export async function signInWithProvider(form: FormData) {
  const provider = str(form, "provider");
  if (!oauthProviders().includes(provider as "google" | "azure")) fail("/login", "That sign-in method is not enabled.");
  const supabase = await createClient();
  const origin = (await headers()).get("origin") ?? env().NEXT_PUBLIC_APP_URL;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: provider as "google" | "azure",
    options: { redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(safeNext(str(form, "next")))}`, scopes: provider === "azure" ? "email" : undefined },
  });
  if (error || !data.url) fail("/login", error?.message ?? "Could not start sign-in.");
  redirect(data.url);
}

/** Sends a password reset link. Always shows the same message, so the form does not reveal who has an account. */
export async function requestPasswordReset(form: FormData) {
  const email = z.string().email().safeParse(str(form, "email"));
  if (!email.success) fail("/login?mode=forgot", "Enter the email address you sign in with.");
  const supabase = await createClient();
  // The link goes out from the organisation's own mailbox (see request_password_reset and mail-send).
  await supabase.rpc("request_password_reset", { p_email: email.data });
  redirect("/login?notice=" + encodeURIComponent("If that email has an account, a reset link is on its way. It works for one hour."));
}

const newPassword = z
  .object({ password: z.string().min(12, "Use at least 12 characters."), confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: "The two passwords do not match." });

/** Sets a new password for the person who opened the reset link. */
export async function setNewPassword(form: FormData) {
  const parsed = newPassword.safeParse({ password: String(form.get("password") ?? ""), confirm: String(form.get("confirm") ?? "") });
  if (!parsed.success) fail("/login/reset", parsed.error.issues[0]?.message ?? "Check the form.");
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) fail("/login?mode=forgot", "That reset link has expired. Ask for a new one.");
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    // People with an authenticator app must confirm a code before the password can change.
    if (error.code === "insufficient_aal") redirect(`/mfa?stepup=1&next=${encodeURIComponent("/login/reset")}`);
    fail("/login/reset", error.code === "same_password" ? "Choose a password you have not used here before." : error.message);
  }
  redirect("/today?notice=" + encodeURIComponent("Your password has been changed."));
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}

export async function signOutEverywhere() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "global" });
  redirect("/login?notice=" + encodeURIComponent("Signed out on every device."));
}
