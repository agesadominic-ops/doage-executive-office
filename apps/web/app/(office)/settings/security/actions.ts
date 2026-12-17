"use server";

import { done, explain, fail } from "@/lib/actions";
import { requireOffice } from "@/lib/context";

const BACK = "/settings/security";

/** Turns the 7 AM briefing and the Friday team report on or off for the signed-in person. */
export async function saveEmailSummaries(form: FormData) {
  const office = await requireOffice();
  const { data: user } = await office.supabase.auth.getUser();
  if (!user.user) fail(BACK, "Sign in again.");
  const { error } = await office.supabase.from("profiles")
    .update({ briefing_daily: form.get("briefing_daily") === "on", report_weekly: form.get("report_weekly") === "on" })
    .eq("id", user.user.id);
  if (error) fail(BACK, explain(error));
  done(BACK, "Email summaries saved.");
}
