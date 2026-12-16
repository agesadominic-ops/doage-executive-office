"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ACTION_PRIORITIES, ACTION_STATUSES } from "@doage/core";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice, requirePermission } from "@/lib/context";

const BACK = "/agenda";

export async function addAction(form: FormData) {
  const office = await requireOffice();
  requirePermission(office, "agenda.manage", BACK);
  const parsed = z
    .object({
      title: z.string().min(2, "Describe the action.").max(300),
      description: z.string().max(5000).nullable(),
      business_id: z.string().uuid().nullable(),
      owner_membership_id: z.string().uuid().nullable(),
      owner_label: z.string().max(120).nullable(),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      priority: z.enum(ACTION_PRIORITIES),
    })
    .safeParse({
      title: str(form, "title"),
      description: optional(form, "description"),
      business_id: optional(form, "business_id"),
      owner_membership_id: optional(form, "owner_membership_id"),
      owner_label: optional(form, "owner_label"),
      due_date: optional(form, "due_date"),
      priority: str(form, "priority") || "normal",
    });
  if (!parsed.success) fail(BACK, parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.business_id && !office.businesses.some((b) => b.id === parsed.data.business_id)) fail(BACK, "That business was not found.");
  const { error } = await office.supabase.from("action_items").insert({ ...parsed.data, org_id: office.org.id, created_by: office.user.id, source_type: "manual" });
  if (error) fail(BACK, explain(error));
  revalidatePath(BACK);
  revalidatePath("/today");
  done(BACK, "Action added to the agenda.");
}

export async function setActionStatus(form: FormData) {
  const office = await requireOffice();
  const back = str(form, "back") === "/today" ? "/today" : BACK;
  const parsed = z.object({ id: z.string().uuid(), status: z.enum(ACTION_STATUSES) }).safeParse({ id: str(form, "id"), status: str(form, "status") });
  if (!parsed.success) fail(back, "That status is not allowed.");
  const { error, count } = await office.supabase
    .from("action_items")
    .update({ status: parsed.data.status, completed_at: parsed.data.status === "done" ? new Date().toISOString() : null }, { count: "exact" })
    .eq("id", parsed.data.id);
  if (error || count === 0) fail(back, error ? explain(error) : "You do not have permission to change that action.");
  revalidatePath(BACK);
  revalidatePath("/today");
  done(back, "Action updated.");
}
