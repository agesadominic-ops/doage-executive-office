"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { PROJECT_STATUSES } from "@/lib/portfolio";
import { assigneeColumns, ISSUE_PRIORITIES, ISSUE_STATUSES, parseAssignee } from "@/lib/issues";

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();

export async function createProject(form: FormData) {
  const office = await requireOffice();
  const back = "/projects";
  const business = office.businesses.find((b) => b.id === str(form, "business_id"));
  if (!business) fail(back, "Choose a business.");
  const parsed = z.object({
    name: z.string().min(2, "Give the project a name.").max(200),
    status: z.enum(PROJECT_STATUSES),
    owner_name: z.string().max(160).nullable(),
    due_date: day,
    description: z.string().max(8000).nullable(),
  }).safeParse({ name: str(form, "name"), status: str(form, "status") || "active", owner_name: optional(form, "owner_name"), due_date: optional(form, "due_date"), description: optional(form, "description") });
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  const { data, error } = await office.supabase.from("projects")
    .insert({ ...parsed.data, org_id: office.org.id, business_id: business.id, created_by: office.user.id }).select("id").single();
  if (error || !data) fail(back, explain(error));
  revalidatePath("/projects");
  done(`/projects/${data.id}`, "Project created. Add its issues below.");
}

async function assignee(form: FormData, back: string) {
  const office = await requireOffice();
  const people = await listPeople(office);
  const a = parseAssignee((k) => str(form, k), people.filter((p) => p.status === "active").map((p) => p.membershipId));
  if ("error" in a) fail(back, a.error);
  return a;
}

async function notify(issueId: string, note: string | null, back: string) {
  const office = await requireOffice();
  const { error } = await office.supabase.rpc("notify_issue_assignee", { p_issue: issueId, p_note: note });
  if (error) fail(back, `Saved, but the email could not be queued: ${explain(error)}`);
}

export async function addIssue(form: FormData) {
  const office = await requireOffice();
  const projectId = uuid.safeParse(str(form, "project_id"));
  if (!projectId.success) fail("/projects", "Project not found.");
  const back = `/projects/${projectId.data}`;
  const parsed = z.object({
    title: z.string().min(2, "Describe the issue in a few words.").max(200),
    description: z.string().max(8000).nullable(),
    priority: z.enum(ISSUE_PRIORITIES),
    due_date: day,
  }).safeParse({ title: str(form, "title"), description: optional(form, "description"), priority: str(form, "priority") || "normal", due_date: optional(form, "due_date") });
  if (!parsed.success) fail(back, parsed.error.issues[0]?.message ?? "Check the form.");
  const a = await assignee(form, back);
  // org_id and business_id are set from the project by the database.
  const { data, error } = await office.supabase.from("project_issues")
    .insert({ ...parsed.data, ...assigneeColumns(a), project_id: projectId.data, org_id: office.org.id, business_id: office.businesses[0]?.id })
    .select("id").single();
  if (error || !data) fail(back, explain(error));
  if (form.get("notify") === "on" && a.kind !== "none") await notify(data.id, null, back);
  revalidatePath(back);
  done(back, form.get("notify") === "on" && a.kind !== "none" ? "Issue logged. The assignee will get an email." : "Issue logged.");
}

export async function updateIssue(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  const projectId = uuid.safeParse(str(form, "project_id"));
  if (!id.success || !projectId.success) fail("/projects", "Issue not found.");
  const back = `/projects/${projectId.data}#issue-${id.data}`;
  const parsed = z.object({ status: z.enum(ISSUE_STATUSES), priority: z.enum(ISSUE_PRIORITIES), due_date: day })
    .safeParse({ status: str(form, "status"), priority: str(form, "priority"), due_date: optional(form, "due_date") });
  if (!parsed.success) fail(back, "Some of the values are not valid.");
  const row: Record<string, unknown> = { ...parsed.data };
  // The assignee fields are only sent by people who can reassign.
  if (form.has("assignee")) Object.assign(row, assigneeColumns(await assignee(form, back)));
  const { error, count } = await office.supabase.from("project_issues").update(row, { count: "exact" }).eq("id", id.data);
  if (error || count === 0) fail(back, error ? explain(error) : "You cannot change that issue.");
  const note = optional(form, "note");
  if (note) {
    const { error: e } = await office.supabase.from("project_issue_updates").insert({ org_id: office.org.id, issue_id: id.data, body: note.slice(0, 4000) });
    if (e) fail(back, explain(e));
  }
  if (form.get("notify") === "on") await notify(id.data, note, back);
  revalidatePath(`/projects/${projectId.data}`);
  revalidatePath("/projects");
  done(back, form.get("notify") === "on" ? "Issue updated. The assignee will get an email." : "Issue updated.");
}

export async function deleteIssue(form: FormData) {
  const office = await requireOffice();
  const id = uuid.safeParse(str(form, "id"));
  const projectId = uuid.safeParse(str(form, "project_id"));
  if (!id.success || !projectId.success) fail("/projects", "Issue not found.");
  const back = `/projects/${projectId.data}`;
  const { error, count } = await office.supabase.from("project_issues").delete({ count: "exact" }).eq("id", id.data);
  if (error || count === 0) fail(back, error ? explain(error) : "You cannot delete that issue.");
  revalidatePath(back);
  done(back, "Issue deleted.");
}
