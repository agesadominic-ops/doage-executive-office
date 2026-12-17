"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ACTION_PRIORITIES, ACTION_STATUSES } from "@doage/core";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice, requirePermission } from "@/lib/context";
import { listPeople } from "@/lib/people";

const uuid = z.string().uuid();

export async function delegateTask(form: FormData) {
  const office = await requireOffice();
  const back = "/tasks?tab=delegated";
  requirePermission(office, "agenda.manage", "/tasks");
  const people = (await listPeople(office)).filter((p) => p.status === "active");
  const parsed = z.object({
    owner_membership_id: z.string().refine((id) => people.some((p) => p.membershipId === id), "Choose who should do it."),
    title: z.string().min(2, "Say what needs doing.").max(300),
    description: z.string().max(8000).nullable(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    priority: z.enum(ACTION_PRIORITIES),
    business_id: z.string().uuid().nullable(),
  }).safeParse({
    owner_membership_id: str(form, "owner_membership_id"), title: str(form, "title"), description: optional(form, "description"),
    due_date: optional(form, "due_date"), priority: str(form, "priority") || "normal", business_id: optional(form, "business_id"),
  });
  if (!parsed.success) fail("/tasks#delegate", parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.business_id && !office.businesses.some((b) => b.id === parsed.data.business_id)) fail("/tasks#delegate", "That business was not found.");
  const { data, error } = await office.supabase.from("action_items")
    .insert({ ...parsed.data, org_id: office.org.id, created_by: office.user.id, source_type: "delegated" }).select("id").single();
  if (error || !data) fail("/tasks#delegate", explain(error));
  const notify = form.get("notify") === "on" && parsed.data.owner_membership_id !== office.membership.id;
  if (notify) {
    const { error: e } = await office.supabase.rpc("notify_task", { p_item: data.id, p_to: "owner", p_note: null });
    if (e) fail(back, `Task saved, but the email could not be queued: ${explain(e)}`);
  }
  const who = people.find((p) => p.membershipId === parsed.data.owner_membership_id)?.name ?? "them";
  revalidatePath("/tasks");
  revalidatePath("/agenda");
  revalidatePath("/today");
  done(back, notify ? `Delegated to ${who}. They will get an email.` : `Delegated to ${who}.`);
}

export async function updateTask(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/tasks", "Task not found.");
  const back = `/tasks/${id.data}`;
  const status = str(form, "status");
  const note = optional(form, "note");
  const { data: task } = await office.supabase.from("action_items").select("id, status, owner_membership_id, created_by").eq("id", id.data).maybeSingle();
  if (!task) fail("/tasks", "Task not found.");
  if (status && status !== task.status) {
    if (!(ACTION_STATUSES as readonly string[]).includes(status)) fail(back, "That status is not allowed.");
    const { error, count } = await office.supabase.from("action_items").update({ status }, { count: "exact" }).eq("id", id.data);
    if (error || count === 0) fail(back, error ? explain(error) : "You cannot change this task.");
  }
  if (note) {
    const { error } = await office.supabase.from("action_item_updates").insert({ org_id: office.org.id, action_item_id: id.data, body: note.slice(0, 4000) });
    if (error) fail(back, explain(error));
  }
  if (!note && (!status || status === task.status)) fail(back, "Change the status or write an update first.");
  // Tell the other side: the owner reports back to whoever delegated it, and the delegator nudges the owner.
  if (form.get("notify") === "on") {
    const to = task.owner_membership_id === office.membership.id ? "delegator" : "owner";
    const { error } = await office.supabase.rpc("notify_task", { p_item: id.data, p_to: to, p_note: note });
    if (error) fail(back, `Saved, but the email could not be queued: ${explain(error)}`);
  }
  revalidatePath(back);
  revalidatePath("/tasks");
  revalidatePath("/agenda");
  revalidatePath("/today");
  done(back, form.get("notify") === "on" ? "Saved and emailed." : "Saved.");
}
