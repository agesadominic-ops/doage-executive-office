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
