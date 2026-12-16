"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";

const BACK = "/settings/calendars";

function friendly(error: { message: string; code?: string } | null) {
  // Validation messages from the database are written for people; pass them through.
  if (error?.code === "22023") return error.message;
  return explain(error);
}

export async function addCalendar(form: FormData) {
  const office = await requireOffice();
  const url = str(form, "url");
  const label = str(form, "label").slice(0, 80);
  if (!url) fail(BACK, "Paste the calendar's private address.");
  const { error } = await office.supabase.rpc("add_calendar_feed", { p_org: office.org.id, p_label: label, p_url: url });
  if (error) fail(BACK, friendly(error));
  revalidatePath(BACK);
  done(BACK, "Calendar added. Busy times appear within a minute or two; refresh this page to check.");
}

export async function removeCalendar(form: FormData) {
  const office = await requireOffice();
  const id = z.string().uuid().safeParse(str(form, "id"));
  if (!id.success) fail(BACK, "That calendar was not found.");
  const { error } = await office.supabase.rpc("remove_calendar_feed", { p_feed: id.data });
  if (error) fail(BACK, friendly(error));
  revalidatePath(BACK);
  done(BACK, "Calendar removed. Its busy times no longer block bookings.");
}

export async function syncCalendars() {
  const office = await requireOffice();
  const { error } = await office.supabase.rpc("sync_my_calendars", { p_org: office.org.id });
  if (error) fail(BACK, friendly(error));
  revalidatePath(BACK);
  done(BACK, "Reading your calendars now. Refresh in a minute to see the result.");
}
