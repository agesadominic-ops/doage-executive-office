"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { cleanTranscript, MAX_TRANSCRIPT } from "@/lib/meetings";

const uuid = z.string().uuid();
const MAX_FILE = 2 * 1024 * 1024;

const details = z.object({
  title: z.string().min(2, "Give the meeting a title.").max(200),
  business_id: uuid.nullable(),
  held_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Give the date and time of the meeting."),
  duration_minutes: z.coerce.number().int().min(0).max(1440).nullable(),
  participants: z.string().max(2000).nullable(),
  visibility: z.enum(["private", "shared"]),
});

/** The form sends local Nairobi time; store it as a timestamp. */
function nairobi(local: string) {
  return `${local}:00+03:00`;
}

function readDetails(form: FormData) {
  const duration = optional(form, "duration_minutes");
  return details.safeParse({
    title: str(form, "title"),
    business_id: optional(form, "business_id"),
    held_at: str(form, "held_at"),
    duration_minutes: duration === null ? null : duration,
    participants: optional(form, "participants"),
    visibility: str(form, "visibility") || "private",
  });
}

export async function createMeeting(form: FormData) {
  const office = await requireOffice();
  const source = z.enum(["live", "upload", "paste"]).catch("paste").parse(str(form, "source"));
  const back = source === "live" ? "/meetings/record" : "/meetings?new=1";
  const parsed = readDetails(form);
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.business_id && !office.businesses.some((b) => b.id === parsed.data.business_id)) fail(back, "That business was not found.");
  if (parsed.data.visibility === "shared" && !parsed.data.business_id) fail(back, "Choose a business to share the meeting with, or keep it private.");

  let transcript = str(form, "transcript");
  let finalSource = source;
  const file = form.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_FILE) fail(back, "Transcript files can be up to 2 MB.");
    if (!/\.(txt|vtt|srt|md)$/i.test(file.name)) fail(back, "Upload a .txt, .vtt or .srt transcript. Meet, Zoom and Teams can all export one.");
    transcript = await file.text();
    finalSource = "upload";
  }
  transcript = cleanTranscript(transcript, file instanceof File ? file.name : "");
  if (transcript.length < 20) fail(back, source === "live" ? "Nothing was captured. Check the microphone and try again." : "Paste the transcript or choose a file.");
  if (transcript.length > MAX_TRANSCRIPT) fail(back, "That transcript is too long. Split it into parts of up to 400,000 characters.");

  const { data, error } = await office.supabase
    .from("meetings")
    .insert({ ...parsed.data, held_at: nairobi(parsed.data.held_at), org_id: office.org.id, source: finalSource, transcript })
    .select("id")
    .single<{ id: string }>();
  if (error || !data) fail(back, explain(error));
  revalidatePath("/meetings");
  redirect(`/meetings/${data.id}?notice=${encodeURIComponent("Saved. Your assistant writes the notes at the next review (6:43, 12:43 or 17:43).")}`);
}

export async function updateMeeting(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/meetings", "That meeting was not found.");
  const back = `/meetings/${id.data}`;
  const parsed = readDetails(form);
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.visibility === "shared" && !parsed.data.business_id) fail(back, "Choose a business to share the meeting with, or keep it private.");
  const { error } = await office.supabase.from("meetings").update({ ...parsed.data, held_at: nairobi(parsed.data.held_at) }).eq("id", id.data);
  if (error) fail(back, explain(error));
  revalidatePath("/meetings");
  revalidatePath(back);
  done(back, "Saved.");
}

export async function deleteMeeting(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/meetings", "That meeting was not found.");
  if (str(form, "confirm") !== "yes") fail(`/meetings/${id.data}`, "Tick the box to confirm you want to delete this meeting.");
  const { error, count } = await office.supabase.from("meetings").delete({ count: "exact" }).eq("id", id.data);
  if (error) fail(`/meetings/${id.data}`, explain(error));
  if (!count) fail(`/meetings/${id.data}`, "Only the person who added a meeting can delete it.");
  revalidatePath("/meetings");
  done("/meetings", "Meeting deleted. Tasks and promises taken from it stay on your agenda and in My office.");
}
