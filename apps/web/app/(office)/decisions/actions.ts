"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { parseOptions } from "@/lib/decisions";

const uuid = z.string().uuid();

function refresh(id?: string) {
  revalidatePath("/decisions");
  revalidatePath("/today");
  if (id) revalidatePath(`/decisions/${id}`);
}

const fields = z.object({
  title: z.string().min(3, "Give the decision a short title.").max(200),
  question: z.string().min(3, "Write the question to be decided.").max(1000),
  background: z.string().max(8000).nullable(),
  options: z.array(z.object({ label: z.string().min(1), detail: z.string().optional() })).min(2, "Give at least two options, one per line.").max(6, "Give at most six options."),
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
} as const;

export async function setDecisionStatus(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/decisions", "That decision was not found.");
  const back = `/decisions/${id.data}`;
  const status = z.enum(["in_review", "draft", "withdrawn", "approved", "rejected", "deferred"]).safeParse(str(form, "status"));
  if (!status.success) fail(back, "Choose what to do.");
  const update: Record<string, unknown> = { status: status.data };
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
