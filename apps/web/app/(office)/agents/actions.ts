"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ACTION_PRIORITIES } from "@doage/core";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice, requirePermission } from "@/lib/context";
import { isAgentKey, readRecommendations } from "@/lib/agents";
import { listPeople } from "@/lib/people";

const uuid = z.string().uuid();

export async function giveAgentTask(form: FormData) {
  const office = await requireOffice();
  const back = "/agents#ask";
  if (!office.can("agenda.manage") && !office.can("agents.configure")) fail("/agents", "You do not have permission to give the team tasks.");
  const parsed = z.object({
    agent_key: z.string().refine(isAgentKey, "Choose who should take it."),
    title: z.string().min(2, "Give the task a short title.").max(300),
    brief: z.string().min(2, "Say what you need.").max(8000),
    business_id: z.string().uuid().nullable(),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  }).safeParse({ agent_key: str(form, "agent_key") || "chief_of_staff", title: str(form, "title") || str(form, "brief").slice(0, 80), brief: str(form, "brief"), business_id: optional(form, "business_id"), due_date: optional(form, "due_date") });
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  if (parsed.data.business_id && !office.businesses.some((b) => b.id === parsed.data.business_id)) fail(back, "That business was not found.");
  const { data, error } = await office.supabase.from("agent_tasks").insert({ ...parsed.data, org_id: office.org.id, requested_by: office.user.id }).select("id").single();
  if (error || !data) fail(back, explain(error));
  revalidatePath("/agents");
  done(`/agents/tasks/${data.id}`, "Task given. The team works on it at the next review.");
}

export async function followUpAgentTask(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/agents", "Task not found.");
  const back = `/agents/tasks/${id.data}`;
  const body = str(form, "body");
  if (body.length < 1) fail(back, "Write your follow-up first.");
  const to = str(form, "to_agent");
  const { error } = await office.supabase.from("agent_messages").insert({ org_id: office.org.id, task_id: id.data, from_user: office.user.id, to_agent: isAgentKey(to) ? to : null, body: body.slice(0, 8000) });
  if (error) fail(back, explain(error));
  revalidatePath(back);
  done(back, "Sent. The team picks it up at the next review.");
}

export async function cancelAgentTask(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/agents", "Task not found.");
  const back = `/agents/tasks/${id.data}`;
  const { error, count } = await office.supabase.from("agent_tasks").update({ status: "cancelled" }, { count: "exact" }).eq("id", id.data);
  if (error || count === 0) fail(back, error ? explain(error) : "You cannot cancel this task.");
  revalidatePath(back);
  done(back, "Task cancelled.");
}

/** Turns one of the team's recommendations into a real task for a person. Nothing happens until someone does it. */
export async function recommendationToTask(form: FormData) {
  const office = await requireOffice();
  requirePermission(office, "agenda.manage", "/agents");
  const id = uuid.safeParse(str(form, "id"));
  if (!id.success) fail("/agents", "Task not found.");
  const back = `/agents/tasks/${id.data}`;
  const index = Number(str(form, "index"));
  const { data: task } = await office.supabase.from("agent_tasks").select("id, business_id, recommendations, title").eq("id", id.data).maybeSingle();
  if (!task) fail("/agents", "Task not found.");
  const rec = readRecommendations(task.recommendations)[index];
  if (!rec) fail(back, "That recommendation was not found.");
  const people = (await listPeople(office)).filter((p) => p.status === "active");
  const owner = str(form, "owner_membership_id");
  if (!people.some((p) => p.membershipId === owner)) fail(back, "Choose who should do it.");
  const priority = (ACTION_PRIORITIES as readonly string[]).includes(str(form, "priority")) ? str(form, "priority") : "normal";
  const description = [rec.rationale, rec.evidence ? `Evidence: ${rec.evidence}` : null, `From the AI management team: ${task.title}`].filter(Boolean).join("\n\n");
  const { data, error } = await office.supabase.from("action_items").insert({
    org_id: office.org.id, business_id: task.business_id, title: rec.title.slice(0, 300), description, owner_membership_id: owner,
    due_date: optional(form, "due_date") ?? rec.due_date ?? null, priority, created_by: office.user.id, source_type: "agent_recommendation", source_id: task.id,
  }).select("id").single();
  if (error || !data) fail(back, explain(error));
  if (form.get("notify") === "on" && owner !== office.membership.id) {
    const { error: e } = await office.supabase.rpc("notify_task", { p_item: data.id, p_to: "owner", p_note: null });
    if (e) fail(back, `Task created, but the email could not be queued: ${explain(e)}`);
  }
  revalidatePath("/tasks");
  revalidatePath("/agenda");
  done(back, "Added as a task.");
}

export async function updateAgent(form: FormData) {
  const office = await requireOffice();
  requirePermission(office, "agents.configure", "/agents");
  const key = str(form, "key");
  if (!isAgentKey(key)) fail("/agents", "Unknown agent.");
  const back = `/agents/${key}`;
  const businessIds = form.getAll("business_ids").map(String).filter((id) => office.businesses.some((b) => b.id === id));
  const { error, count } = await office.supabase.from("agents").update({
    instructions: optional(form, "instructions")?.slice(0, 4000) ?? null,
    business_ids: businessIds,
    enabled: form.get("enabled") === "on",
  }, { count: "exact" }).eq("org_id", office.org.id).eq("key", key);
  if (error || count === 0) fail(back, error ? explain(error) : "You cannot change this agent.");
  revalidatePath("/agents");
  revalidatePath(back);
  done(back, "Saved.");
}
