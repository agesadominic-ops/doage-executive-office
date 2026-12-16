"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const uuid = z.string().uuid();

function str(form: FormData, key: string) {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

/** Public: request a meeting. The database re-checks the slot and prevents double booking. */
export async function bookMeeting(form: FormData) {
  const slug = str(form, "slug").toLowerCase();
  const safeSlug = /^[a-z0-9-]{3,60}$/.test(slug) ? slug : "";
  const back = (msg: string) => redirect(`/book/${safeSlug}?type=${encodeURIComponent(str(form, "type"))}&error=${encodeURIComponent(msg)}`);
  const parsed = z
    .object({
      type: uuid,
      start: z.string().datetime({ offset: true }),
      name: z.string().min(2, "Enter your name.").max(120),
      email: z.string().email("Enter a valid email address.").max(254),
      note: z.string().max(2000, "The note is too long.").optional(),
      website: z.literal(""), // a hidden field people never fill; bots often do
    })
    .safeParse({ type: str(form, "type"), start: str(form, "start"), name: str(form, "name"), email: str(form, "email"), note: str(form, "note") || undefined, website: str(form, "website") });
  if (!parsed.success) back(parsed.error.issues[0]?.message ?? "Check the form.");
  const { type, start, name, email, note } = parsed.data!;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("book_meeting", { p_type: type, p_start: start, p_name: name, p_email: email, p_note: note ?? null });
  if (error) back(error.code === "P0001" || error.code === "P0002" ? error.message : "Something went wrong. Please try again.");
  const result = data as { id: string; token: string };
  redirect(`/book/manage/${result.id}?t=${result.token}&new=1`);
}

/** Public: cancel with the private link from the confirmation page. */
export async function cancelMeeting(form: FormData) {
  const id = uuid.safeParse(str(form, "id"));
  const token = str(form, "t");
  if (!id.success || !/^[0-9a-f]{64}$/.test(token)) redirect("/book/manage/invalid");
  const supabase = await createClient();
  const { data } = await supabase.rpc("cancel_booking_by_token", { p_id: id.data, p_token: token });
  redirect(`/book/manage/${id.data}?t=${token}&${data ? "cancelled=1" : "error=1"}`);
}
