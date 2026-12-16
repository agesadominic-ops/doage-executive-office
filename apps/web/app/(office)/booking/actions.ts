"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { SLUG_PATTERN, isValidTimeZone, localToIso } from "@/lib/booking";
import { requireOffice } from "@/lib/context";

const uuid = z.string().uuid();
const time = z.string().regex(/^\d{2}:\d{2}$/, "Use a time such as 09:00.");

function back(form: FormData) {
  const page = str(form, "page_id");
  return uuid.safeParse(page).success ? `/booking?page=${page}` : "/booking";
}

function refresh() {
  revalidatePath("/booking");
  revalidatePath("/today");
}

export async function createBookingPage(form: FormData) {
  const office = await requireOffice();
  const parsed = z
    .object({
      slug: z.string().regex(SLUG_PATTERN, "Use 3 to 60 lowercase letters, numbers and dashes for the link."),
      title: z.string().min(2, "Give the page a title.").max(120),
      intro: z.string().max(2000).nullable(),
      timezone: z.string().refine(isValidTimeZone, "Choose a valid time zone."),
      business_id: uuid.nullable(),
    })
    .safeParse({
      slug: str(form, "slug").toLowerCase(),
      title: str(form, "title"),
      intro: optional(form, "intro"),
      timezone: str(form, "timezone") || "Africa/Nairobi",
      business_id: optional(form, "business_id"),
    });
  if (!parsed.success) fail("/booking", parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.business_id && !office.businesses.some((b) => b.id === parsed.data.business_id)) fail("/booking", "That business was not found.");
  const { data, error } = await office.supabase
    .from("booking_pages")
    .insert({ ...parsed.data, org_id: office.org.id, owner_membership_id: office.membership.id })
    .select("id")
    .single<{ id: string }>();
  if (error) fail("/booking", error.code === "23505" ? "That link is already taken. Choose another." : explain(error));
  // A sensible default week so the page works at once: weekdays 09:00 to 17:00, and one meeting type.
  await office.supabase.from("availability_rules").insert(
    [1, 2, 3, 4, 5].map((weekday) => ({ org_id: office.org.id, page_id: data.id, weekday, start_time: "09:00", end_time: "17:00" })),
  );
  await office.supabase.from("meeting_types").insert({ org_id: office.org.id, page_id: data.id, name: "Introductory meeting", duration_min: 30 });
  refresh();
  done(`/booking?page=${data.id}`, "Booking page created with weekday hours and a 30-minute meeting. Adjust them below.");
}

export async function updateBookingPage(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const parsed = z
    .object({
      id: uuid,
      title: z.string().min(2).max(120),
      intro: z.string().max(2000).nullable(),
      timezone: z.string().refine(isValidTimeZone, "Choose a valid time zone."),
      active: z.boolean(),
    })
    .safeParse({ id: str(form, "page_id"), title: str(form, "title"), intro: optional(form, "intro"), timezone: str(form, "timezone"), active: form.get("active") === "on" });
  if (!parsed.success) fail(to, parsed.error.issues[0]?.message ?? "Check the form.");
  const { id, ...values } = parsed.data;
  const { error, count } = await office.supabase.from("booking_pages").update(values, { count: "exact" }).eq("id", id);
  if (error || count === 0) fail(to, error ? explain(error) : "You do not have permission to change that page.");
  refresh();
  done(to, values.active ? "Page saved." : "Page saved. It is switched off, so guests can't book.");
}

export async function addMeetingType(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const n = (key: string, fallback: number) => (str(form, key) === "" ? fallback : Number(str(form, key)));
  const parsed = z
    .object({
      page_id: uuid,
      name: z.string().min(2, "Name the meeting.").max(120),
      description: z.string().max(1000).nullable(),
      duration_min: z.number().int().min(10).max(480),
      buffer_after_min: z.number().int().min(0).max(120),
      min_notice_hours: z.number().int().min(0).max(720),
      max_per_day: z.number().int().min(1).max(50).nullable(),
      requires_approval: z.boolean(),
      location: z.string().min(2).max(300),
    })
    .safeParse({
      page_id: str(form, "page_id"),
      name: str(form, "name"),
      description: optional(form, "description"),
      duration_min: n("duration_min", 30),
      buffer_after_min: n("buffer_after_min", 10),
      min_notice_hours: n("min_notice_hours", 12),
      max_per_day: str(form, "max_per_day") === "" ? null : Number(str(form, "max_per_day")),
      requires_approval: form.get("requires_approval") === "on",
      location: str(form, "location") || "Video call; the link is sent when the meeting is confirmed",
    });
  if (!parsed.success) fail(to, parsed.error.issues[0]?.message ?? "Check the numbers in the form.");
  const { error } = await office.supabase.from("meeting_types").insert({ ...parsed.data, org_id: office.org.id });
  if (error) fail(to, explain(error));
  refresh();
  done(to, "Meeting type added.");
}

export async function toggleMeetingType(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail(to, "Meeting type not found.");
  const { error } = await office.supabase.from("meeting_types").update({ active: str(form, "active") === "true" }).eq("id", id.data);
  if (error) fail(to, explain(error));
  refresh();
  done(to, "Meeting type updated.");
}

export async function deleteMeetingType(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail(to, "Meeting type not found.");
  const { error } = await office.supabase.from("meeting_types").delete().eq("id", id.data);
  if (error) fail(to, explain(error));
  refresh();
  done(to, "Meeting type removed. Existing bookings are kept.");
}

export async function addAvailability(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const parsed = z
    .object({ page_id: uuid, weekday: z.coerce.number().int().min(1).max(7), start_time: time, end_time: time })
    .refine((v) => v.end_time > v.start_time, "The end must be after the start.")
    .safeParse({ page_id: str(form, "page_id"), weekday: str(form, "weekday"), start_time: str(form, "start_time"), end_time: str(form, "end_time") });
  if (!parsed.success) fail(to, parsed.error.issues[0]?.message ?? "Check the times.");
  const { error } = await office.supabase.from("availability_rules").insert({ ...parsed.data, org_id: office.org.id });
  if (error) fail(to, explain(error));
  refresh();
  done(to, "Hours added.");
}

export async function deleteAvailability(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail(to, "Not found.");
  const { error } = await office.supabase.from("availability_rules").delete().eq("id", id.data);
  if (error) fail(to, explain(error));
  refresh();
  done(to, "Hours removed.");
}

export async function addBlock(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const parsed = z
    .object({ page_id: uuid, starts_at: z.string().datetime({ offset: true }), ends_at: z.string().datetime({ offset: true }), note: z.string().max(300).nullable() })
    .refine((v) => v.ends_at > v.starts_at, "The end must be after the start.")
    .safeParse({
      page_id: str(form, "page_id"),
      starts_at: localToIso(str(form, "from"), str(form, "timezone")) ?? "",
      ends_at: localToIso(str(form, "to"), str(form, "timezone")) ?? "",
      note: optional(form, "note"),
    });
  if (!parsed.success) fail(to, parsed.error.issues[0]?.message ?? "Check the times.");
  const { error } = await office.supabase.from("booking_blocks").insert({ ...parsed.data, org_id: office.org.id });
  if (error) fail(to, explain(error));
  refresh();
  done(to, "Busy time added. Guests can't book over it.");
}

export async function deleteBlock(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail(to, "Not found.");
  const { error } = await office.supabase.from("booking_blocks").delete().eq("id", id.data);
  if (error) fail(to, explain(error));
  refresh();
  done(to, "Busy time removed.");
}

export async function decideBooking(form: FormData) {
  const office = await requireOffice();
  const to = str(form, "back") === "/today" ? "/today" : back(form);
  const parsed = z.object({ id: uuid, status: z.enum(["confirmed", "declined", "cancelled"]) }).safeParse({ id: str(form, "id"), status: str(form, "status") });
  if (!parsed.success) fail(to, "That change is not allowed.");
  const { error, count } = await office.supabase.from("bookings").update({ status: parsed.data.status }, { count: "exact" }).eq("id", parsed.data.id);
  if (error || count === 0) fail(to, error ? explain(error) : "You do not have permission to change that booking.");
  refresh();
  const word = { confirmed: "confirmed", declined: "declined", cancelled: "cancelled" }[parsed.data.status];
  done(to, `Booking ${word}. The guest is not emailed automatically yet: reply to them from your mail.`);
}
