"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MATTER_STATUSES } from "@doage/core";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";

const uuid = z.string().uuid();

/** Only same-site paths may be used to come back to. */
function backPath(form: FormData, fallback: string) {
  const back = str(form, "back");
  return /^\/(matters|today)(\/[0-9a-f-]{36})?(\?[\w=&%-]*)?$/.test(back) ? back : fallback;
}

function refresh(id?: string) {
  revalidatePath("/matters");
  revalidatePath("/today");
  if (id) revalidatePath(`/matters/${id}`);
}

export async function setMatterStatus(form: FormData) {
  const office = await requireOffice();
  const back = backPath(form, "/matters");
  const parsed = z
    .object({ id: uuid, status: z.enum(MATTER_STATUSES), delegate: uuid.nullable() })
    .safeParse({ id: str(form, "id"), status: str(form, "status"), delegate: optional(form, "delegate") });
  if (!parsed.success) fail(back, "That status is not allowed.");
  const { id, status, delegate } = parsed.data;
  if (status === "delegated" && !delegate) fail(back, "Choose who to delegate the matter to.");
  const update: Record<string, unknown> = { status };
  if (status === "delegated") update.delegated_to_membership_id = delegate;
  const { error, count } = await office.supabase.from("matters").update(update, { count: "exact" }).eq("id", id).eq("org_id", office.org.id);
  if (error || count === 0) fail(back, error ? explain(error) : "You do not have permission to change that matter.");
  refresh(id);
  done(back, "Matter updated.");
}

export async function updateMatter(form: FormData) {
  const office = await requireOffice();
  const id = str(form, "id");
  const back = `/matters/${id}`;
  const parsed = z
    .object({
      id: uuid,
      title: z.string().min(1, "Give the matter a title.").max(300),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      business_id: uuid.nullable(),
      owner_membership_id: uuid.nullable(),
    })
    .safeParse({
      id,
      title: str(form, "title"),
      due_date: optional(form, "due_date"),
      business_id: optional(form, "business_id"),
      owner_membership_id: optional(form, "owner_membership_id"),
    });
  if (!parsed.success) fail(uuid.safeParse(id).success ? back : "/matters", parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.business_id && !office.businesses.some((b) => b.id === parsed.data.business_id)) fail(back, "That business was not found.");
  const { id: _id, ...values } = parsed.data;
  void _id;
  const { error, count } = await office.supabase.from("matters").update(values, { count: "exact" }).eq("id", id).eq("org_id", office.org.id);
  if (error || count === 0) fail(back, error ? explain(error) : "You do not have permission to change that matter.");
  refresh(id);
  done(back, "Matter saved.");
}

export async function addMatter(form: FormData) {
  const office = await requireOffice();
  const parsed = z
    .object({
      title: z.string().min(2, "Describe the matter.").max(300),
      business_id: uuid.nullable(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      counterpart_name: z.string().max(200).nullable(),
      summary: z.string().max(4000).nullable(),
    })
    .safeParse({
      title: str(form, "title"),
      business_id: optional(form, "business_id"),
      due_date: optional(form, "due_date"),
      counterpart_name: optional(form, "counterpart_name"),
      summary: optional(form, "summary"),
    });
  if (!parsed.success) fail("/matters", parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.business_id && !office.businesses.some((b) => b.id === parsed.data.business_id)) fail("/matters", "That business was not found.");
  const { data, error } = await office.supabase
    .from("matters")
    .insert({ ...parsed.data, org_id: office.org.id, owner_membership_id: office.membership.id, status: "in_progress" })
    .select("id")
    .single<{ id: string }>();
  if (error || !data) fail("/matters", explain(error));
  refresh();
  done(`/matters/${data.id}`, "Matter added to the register.");
}

export async function addMatterNote(form: FormData) {
  const office = await requireOffice();
  const id = str(form, "id");
  const parsed = z.object({ id: uuid, note: z.string().min(1, "Write a note.").max(4000) }).safeParse({ id, note: str(form, "note") });
  if (!parsed.success) fail(uuid.safeParse(id).success ? `/matters/${id}` : "/matters", parsed.error.issues[0]?.message ?? "Check the note.");
  const { error } = await office.supabase
    .from("matter_events")
    .insert({ org_id: office.org.id, matter_id: id, type: "note", actor_id: office.user.id, note: parsed.data.note });
  if (error) fail(`/matters/${id}`, explain(error));
  refresh(id);
  done(`/matters/${id}`, "Note added.");
}

export async function setMatterTriage(form: FormData) {
  const office = await requireOffice();
  const id = str(form, "id");
  const parsed = z.object({ id: uuid, triage: z.enum(["needs_reply", "fyi", "noise"]) }).safeParse({ id, triage: str(form, "triage") });
  if (!parsed.success) fail("/matters", "That choice is not allowed.");
  const { error, count } = await office.supabase.from("matters").update({ triage: parsed.data.triage }, { count: "exact" }).eq("id", id).eq("org_id", office.org.id);
  if (error || count === 0) fail(`/matters/${id}`, error ? explain(error) : "You do not have permission to change that matter.");
  refresh(id);
  done(`/matters/${id}`, "Saved. Claude will keep your choice.");
}
