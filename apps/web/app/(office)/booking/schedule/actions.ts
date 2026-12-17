"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { findClashes, parseGuests } from "@/lib/schedule";

const BACK = "/booking/schedule";

function friendly(error: { message: string; code?: string } | null) {
  if (error?.code === "22023") return error.message;
  return explain(error);
}

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export async function scheduleMeeting(form: FormData) {
  const office = await requireOffice();
  if (!office.can("agenda.manage")) fail(BACK, "You do not have permission to schedule meetings.");
  const title = str(form, "title").slice(0, 200);
  const when = str(form, "starts_at");
  const minutes = Number(str(form, "minutes"));
  const { guests, invalid } = parseGuests(str(form, "guests"));
  const business = z.string().uuid().safeParse(str(form, "business_id"));
  const via = z.enum(["email", "google", "microsoft"]).catch("email").parse(str(form, "send_via") || "email");

  if (title.length < 2) fail(BACK, "Give the meeting a title.");
  if (!LOCAL.test(when)) fail(BACK, "Choose a date and time.");
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 720) fail(BACK, "Choose how long the meeting lasts.");
  if (invalid.length) fail(BACK, `These are not email addresses: ${invalid.slice(0, 3).join(", ")}`);
  if (!guests.length) fail(BACK, "Add at least one person's email address.");

  // Times are entered in Nairobi time (UTC+3, no daylight saving).
  const start = new Date(`${when}:00+03:00`);
  const end = new Date(start.getTime() + minutes * 60_000);

  if (str(form, "anyway") !== "1") {
    const clashes = await findClashes(office.supabase, office.membership.id, start, end);
    if (clashes.length) {
      fail(BACK, `That time clashes with ${clashes.join("; ")}. Tick "Schedule anyway" to keep it, or pick another time.`);
    }
  }

  const { error } = await office.supabase.rpc("schedule_meeting", {
    p_org: office.org.id,
    p_title: title,
    p_start: start.toISOString(),
    p_minutes: minutes,
    p_guests: guests,
    p_location: optional(form, "location"),
    p_agenda: optional(form, "agenda"),
    p_business: business.success ? business.data : null,
    p_timezone: "Africa/Nairobi",
    p_send_via: via,
  });
  if (error) fail(BACK, friendly(error));
  revalidatePath(BACK);
  const who = guests.length === 1 ? guests[0]!.email : `${guests.length} people`;
  if (via === "email") done(BACK, `Meeting scheduled. An invite with a calendar file is on its way to ${who}.`);
  const app = via === "google" ? "Google Calendar" : "Outlook";
  done(BACK, `Meeting scheduled. ${app} is sending the invite to ${who} within a minute${optional(form, "location") ? "" : ", with a video link"}. Refresh to see it.`);
}

export async function cancelScheduledMeeting(form: FormData) {
  const office = await requireOffice();
  const id = z.string().uuid().safeParse(str(form, "id"));
  if (!id.success) fail(BACK, "That meeting was not found.");
  const { error } = await office.supabase.rpc("cancel_scheduled_meeting", { p_invite: id.data });
  if (error) fail(BACK, friendly(error));
  revalidatePath(BACK);
  done(BACK, "Meeting cancelled. Everyone invited gets a cancellation that removes it from their calendar.");
}
