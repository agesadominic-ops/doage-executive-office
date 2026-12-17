"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { CURRENCIES, DEAL_STAGES } from "@/lib/portfolio";

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();

function refresh(id?: string) {
  revalidatePath("/pipeline");
  if (id) revalidatePath(`/pipeline/${id}`);
}

const dealFields = z.object({
  name: z.string().min(2, "Name the opportunity.").max(200),
  business_id: uuid,
  contact_id: uuid.nullable(),
  stage: z.enum(DEAL_STAGES),
  value_amount: z.number().nonnegative().nullable(),
  currency: z.enum(CURRENCIES),
  expected_close: date,
  owner_membership_id: uuid.nullable(),
  next_step: z.string().max(500).nullable(),
  next_step_on: date,
  counterparty: z.string().max(200).nullable(),
});

function readDeal(form: FormData) {
  const value = str(form, "value_amount").replace(/,/g, "");
  return dealFields.safeParse({
    name: str(form, "name"), business_id: str(form, "business_id"), contact_id: optional(form, "contact_id"),
    stage: str(form, "stage") || "lead", value_amount: value === "" ? null : Number(value), currency: str(form, "currency") || "KES",
    expected_close: optional(form, "expected_close"), owner_membership_id: optional(form, "owner_membership_id"),
    next_step: optional(form, "next_step"), next_step_on: optional(form, "next_step_on"), counterparty: optional(form, "counterparty"),
  });
}

export async function addDeal(form: FormData) {
  const office = await requireOffice();
  const parsed = readDeal(form);
  if (!parsed.success) fail("/pipeline#add", parsed.error.issues[0]?.message ?? "Check the form.");
  const d = parsed.data;
  // A new contact can be typed in instead of picked.
  let contactId = d.contact_id;
  const newContact = str(form, "new_contact");
  if (!contactId && newContact.length >= 2) {
    const { data, error } = await office.supabase.from("contacts")
      .insert({ org_id: office.org.id, business_id: d.business_id, full_name: newContact.slice(0, 200), company: d.counterparty, created_by: office.user.id })
      .select("id").single<{ id: string }>();
    if (error || !data) fail("/pipeline#add", explain(error));
    contactId = data.id;
  }
  const { data, error } = await office.supabase.from("deals")
    .insert({ ...d, contact_id: contactId, org_id: office.org.id, created_by: office.user.id, owner_membership_id: d.owner_membership_id ?? office.membership.id })
    .select("id").single<{ id: string }>();
  if (error || !data) fail("/pipeline#add", explain(error));
  refresh();
  redirect(`/pipeline/${data.id}?notice=${encodeURIComponent("Deal added.")}`);
}

export async function updateDeal(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/pipeline", "That deal was not found.");
  const back = `/pipeline/${id.data}`;
  const parsed = readDeal(form);
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  const lost = optional(form, "lost_reason");
  const { error } = await office.supabase.from("deals").update({ ...parsed.data, lost_reason: parsed.data.stage === "lost" ? lost : null }).eq("id", id.data);
  if (error) fail(back, explain(error));
  refresh(id.data);
  done(back, "Saved.");
}

/** Quick stage change from the board. */
export async function moveDeal(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  const stage = z.enum(DEAL_STAGES).safeParse(str(form, "stage"));
  if (!id.success || !stage.success) fail("/pipeline", "That deal was not found.");
  const { error } = await office.supabase.from("deals").update({ stage: stage.data }).eq("id", id.data);
  if (error) fail("/pipeline", explain(error));
  refresh(id.data);
  done(str(form, "back") === "detail" ? `/pipeline/${id.data}` : "/pipeline", stage.data === "won" ? "Won. Well done." : "Moved.");
}

export async function addDealNote(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/pipeline", "That deal was not found.");
  const body = str(form, "body");
  if (!body) fail(`/pipeline/${id.data}`, "Write a note.");
  const { error } = await office.supabase.from("deal_notes").insert({ org_id: office.org.id, deal_id: id.data, body: body.slice(0, 4000), created_by: office.user.id });
  if (error) fail(`/pipeline/${id.data}`, explain(error));
  refresh(id.data);
  done(`/pipeline/${id.data}`, "Note added.");
}

/** Turns the deal's next step into a task for its owner, due on the follow-up date. */
export async function nextStepToTask(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/pipeline", "That deal was not found.");
  const back = `/pipeline/${id.data}`;
  const { data: deal } = await office.supabase.from("deals").select("id, name, business_id, next_step, next_step_on, owner_membership_id")
    .eq("id", id.data).maybeSingle<{ id: string; name: string; business_id: string; next_step: string | null; next_step_on: string | null; owner_membership_id: string | null }>();
  if (!deal) fail("/pipeline", "That deal was not found.");
  if (!deal.next_step) fail(back, "Write the next step first.");
  const { error } = await office.supabase.from("action_items").insert({
    org_id: office.org.id, business_id: deal.business_id, title: `${deal.next_step} (${deal.name})`.slice(0, 300),
    owner_membership_id: deal.owner_membership_id ?? office.membership.id, due_date: deal.next_step_on, priority: "normal",
    created_by: office.user.id, source_type: "deal", source_id: deal.id,
  });
  if (error) fail(back, explain(error));
  revalidatePath("/tasks");
  done(back, "Added to Tasks.");
}
