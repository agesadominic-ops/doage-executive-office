"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { parseOptions, titleFrom } from "@/lib/decisions";
import { checkUpload, MAX_UPLOAD_BYTES, safeFileName } from "@/lib/knowledge";

const uuid = z.string().uuid();

function refresh(id?: string) {
  revalidatePath("/decisions");
  revalidatePath("/today");
  if (id) revalidatePath(`/decisions/${id}`);
}

const fields = z.object({
  title: z.string().min(3, "Give the decision a short title.").max(200),
  question: z.string().min(3, "Write the question to be decided.").max(8000),
  background: z.string().max(8000).nullable(),
  options: z.array(z.object({ label: z.string().min(1), detail: z.string().optional() }))
    .refine((o) => o.length !== 1, "Give at least two options, or leave the options empty for the committee to suggest.")
    .refine((o) => o.length <= 6, "Give at most six options."),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  business_id: uuid.nullable(),
});

function readFields(form: FormData) {
  return fields.safeParse({
    title: str(form, "title"),
    question: str(form, "question"),
    background: optional(form, "background"),
    options: parseOptions(str(form, "options")),
    deadline: optional(form, "deadline"),
    business_id: optional(form, "business_id"),
  });
}

/** The simple way in: write what is on your mind, attach photos or files, and the committee does the rest. */
export async function askCommittee(form: FormData) {
  const office = await requireOffice();
  const BACK = "/decisions";
  const text = str(form, "text");
  if (text.length < 3) fail(BACK, "Write a few words about what is on your mind.");
  if (text.length > 8000) fail(BACK, "Keep it under 8,000 characters. Attach longer documents as files.");
  const businessId = optional(form, "business_id");
  if (businessId && !office.businesses.some((b) => b.id === businessId)) fail(BACK, "That business was not found.");
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > 5) fail(BACK, "Attach up to 5 files.");
  if (files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES) fail(BACK, "The files are too large together (4 MB at most).");
  const checked = files.map((f) => ({ file: f, check: checkUpload(f.name, f.size) }));
  const bad = checked.find((c) => !c.check.ok);
  if (bad && !bad.check.ok) fail(BACK, `${bad.file.name}: ${bad.check.error}`);

  const { data, error } = await office.supabase
    .from("decisions")
    .insert({ org_id: office.org.id, raised_by: office.membership.id, business_id: businessId, title: titleFrom(text), question: text, options: [], status: "in_review" })
    .select("id")
    .single<{ id: string }>();
  if (error || !data) fail(BACK, explain(error));

  const failed: string[] = [];
  for (const { file, check } of checked) {
    if (!check.ok) continue;
    const path = `${office.org.id}/${data.id}/${randomUUID().slice(0, 8)}-${safeFileName(file.name)}`;
    const row = await office.supabase.from("decision_files").insert({
      org_id: office.org.id, decision_id: data.id, name: file.name.slice(0, 255), mime: check.mime, size_bytes: file.size,
      storage_path: path, content_text: check.isText ? (await file.text()).slice(0, 200000) : null,
    });
    const up = row.error ? row.error : (await office.supabase.storage.from("decision-files").upload(path, file, { contentType: check.mime, upsert: false })).error;
    if (up) failed.push(file.name);
  }
  refresh(data.id);
  const note = failed.length
    ? `Sent to the committee, but these files did not upload: ${failed.join(", ")}. Add them again from the request page.`
    : "Sent to the committee. Each seat's view arrives with the next review.";
  redirect(`/decisions/${data.id}?${failed.length ? "error" : "notice"}=${encodeURIComponent(note)}`);
}

export async function addDecisionFiles(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/decisions", "That request was not found.");
  const back = `/decisions/${id.data}`;
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) fail(back, "Choose a file.");
  if (files.length > 5 || files.reduce((n, f) => n + f.size, 0) > MAX_UPLOAD_BYTES) fail(back, "Attach up to 5 files, 4 MB at most together.");
  for (const file of files) {
    const check = checkUpload(file.name, file.size);
    if (!check.ok) fail(back, `${file.name}: ${check.error}`);
    const path = `${office.org.id}/${id.data}/${randomUUID().slice(0, 8)}-${safeFileName(file.name)}`;
    const row = await office.supabase.from("decision_files").insert({
      org_id: office.org.id, decision_id: id.data, name: file.name.slice(0, 255), mime: check.mime, size_bytes: file.size,
      storage_path: path, content_text: check.isText ? (await file.text()).slice(0, 200000) : null,
    });
    if (row.error) fail(back, explain(row.error));
    const up = await office.supabase.storage.from("decision-files").upload(path, file, { contentType: check.mime, upsert: false });
    if (up.error) fail(back, `The upload failed: ${up.error.message}`);
  }
  refresh(id.data);
  done(back, files.length === 1 ? "File added." : "Files added.");
}

export async function createDecision(form: FormData) {
  const office = await requireOffice();
  const parsed = readFields(form);
  if (!parsed.success) fail("/decisions?new=1", parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.business_id && !office.businesses.some((b) => b.id === parsed.data.business_id)) fail("/decisions?new=1", "That business was not found.");
  const status = str(form, "submit") === "review" ? "in_review" : "draft";
  const { data, error } = await office.supabase
    .from("decisions")
    .insert({ ...parsed.data, org_id: office.org.id, raised_by: office.membership.id, status })
    .select("id")
    .single<{ id: string }>();
  if (error || !data) fail("/decisions?new=1", explain(error));
  refresh(data.id);
  redirect(`/decisions/${data.id}?notice=${encodeURIComponent(status === "in_review" ? "Sent to the committee. Its opinions arrive with the next review." : "Saved as a draft.")}`);
}

export async function updateDecision(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/decisions", "That decision was not found.");
  const back = `/decisions/${id.data}`;
  const parsed = readFields(form);
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  const { error } = await office.supabase.from("decisions").update(parsed.data).eq("id", id.data);
  if (error) fail(back, explain(error));
  refresh(id.data);
  done(back, "Saved.");
}

const STATUS_MESSAGES = {
  in_review: "Sent to the committee. Its opinions arrive with the next review.",
  draft: "Moved back to draft.",
  withdrawn: "Withdrawn.",
  approved: "Decision approved and recorded.",
  rejected: "Decision rejected and recorded.",
  deferred: "Decision deferred.",
  noted: "Marked as done.",
} as const;

export async function setDecisionStatus(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/decisions", "That decision was not found.");
  const back = `/decisions/${id.data}`;
  const status = z.enum(["in_review", "draft", "withdrawn", "approved", "rejected", "deferred", "noted"]).safeParse(str(form, "status"));
  if (!status.success) fail(back, "Choose what to do.");
  const update: Record<string, unknown> = { status: status.data };
  if (status.data === "noted") {
    const note = optional(form, "decision_note");
    if (note && note.length > 4000) fail(back, "Keep the note under 4,000 characters.");
    update.decision_note = note;
  }
  if (status.data === "approved" || status.data === "deferred" || status.data === "rejected") {
    if (!office.can("decisions.approve")) fail(back, "Only someone who can approve decisions can do that.");
    const note = optional(form, "decision_note");
    if (note && note.length > 4000) fail(back, "Keep the note under 4,000 characters.");
    update.decision_note = note;
    const option = optional(form, "chosen_option");
    if (status.data === "approved") {
      if (option === null || !/^\d$/.test(option)) fail(back, "Choose the option you are approving.");
      update.chosen_option = Number(option);
    } else if (status.data === "deferred") {
      update.chosen_option = option !== null && /^\d$/.test(option) ? Number(option) : null;
    }
  }
  const { error } = await office.supabase.from("decisions").update(update).eq("id", id.data);
  if (error) fail(back, explain(error));
  refresh(id.data);
  done(back, STATUS_MESSAGES[status.data]);
}
