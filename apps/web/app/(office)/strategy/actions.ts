"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";
import { checkUpload, safeFileName } from "@/lib/knowledge";

const uuid = z.string().uuid();
const LEVELS = ["board", "ceo", "exco", "department", "individual"] as const;
const num = z.preprocess((v) => (typeof v === "string" ? Number(v.replace(/[, ]/g, "")) : v), z.number().finite());

function back(form: FormData, fallback = "/strategy") {
  const b = str(form, "back");
  return b.startsWith("/strategy") ? b : fallback;
}

export async function createPlan(form: FormData) {
  const office = await requireOffice();
  const parsed = z.object({
    year: z.coerce.number().int().min(2000).max(2100),
    title: z.string().min(2, "Give the plan a name.").max(200),
    theme: z.string().max(4000).nullable(),
    business_id: uuid.nullable(),
  }).safeParse({ year: str(form, "year"), title: str(form, "title"), theme: optional(form, "theme"), business_id: optional(form, "business_id") });
  if (!parsed.success) fail("/strategy", parsed.error.issues[0]?.message ?? "Check the form.");
  const { data, error } = await office.supabase.from("strategy_plans")
    .insert({ ...parsed.data, org_id: office.org.id, created_by: office.user.id }).select("id").single();
  if (error || !data) fail("/strategy", explain(error));
  revalidatePath("/strategy");
  done(`/strategy/${data.id}`, "Plan created. Add the board's goals first, then cascade them down.");
}

export async function addObjective(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const parsed = z.object({
    plan_id: uuid,
    parent_id: uuid.nullable(),
    level: z.enum(LEVELS),
    title: z.string().min(2, "Say what the goal is.").max(300),
    description: z.string().max(4000).nullable(),
    owner_membership_id: uuid.nullable(),
    weight: num.pipe(z.number().positive().max(100)),
  }).safeParse({
    plan_id: str(form, "plan_id"), parent_id: optional(form, "parent_id"), level: str(form, "level"), title: str(form, "title"),
    description: optional(form, "description"), owner_membership_id: optional(form, "owner_membership_id"), weight: str(form, "weight") || "1",
  });
  if (!parsed.success) fail(to, parsed.error.issues[0]?.message ?? "Check the form.");
  const { error } = await office.supabase.from("strategy_objectives").insert({ ...parsed.data, org_id: office.org.id, created_by: office.user.id });
  if (error) fail(to, explain(error));
  revalidatePath(to);
  done(to, "Goal added.");
}

export async function deleteObjective(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const id = str(form, "id");
  if (!uuid.safeParse(id).success) fail(to, "That goal was not found.");
  const { error, count } = await office.supabase.from("strategy_objectives").delete({ count: "exact" }).eq("id", id);
  if (error) fail(to, explain(error));
  if (!count) fail(to, "You can't remove that goal.");
  revalidatePath(to);
  done(to, "Goal removed, with the goals and KPIs under it.");
}

export async function addKpi(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const parsed = z.object({
    plan_id: uuid,
    objective_id: uuid,
    name: z.string().min(2, "Name the KPI.").max(200),
    unit: z.enum(["number", "currency", "percent"]),
    currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
    direction: z.enum(["up", "down"]),
    aggregation: z.enum(["sum", "average", "last"]),
    baseline: num,
    annual_target: num,
    frequency: z.enum(["daily", "weekly", "monthly"]),
    owner_membership_id: uuid.nullable(),
  }).safeParse({
    plan_id: str(form, "plan_id"), objective_id: str(form, "objective_id"), name: str(form, "name"), unit: str(form, "unit") || "number",
    currency: str(form, "unit") === "currency" ? (str(form, "currency") || "KES").toUpperCase() : null,
    direction: str(form, "direction") || "up", aggregation: str(form, "aggregation") || "sum", baseline: str(form, "baseline") || "0",
    annual_target: str(form, "annual_target"), frequency: str(form, "frequency") || "monthly", owner_membership_id: optional(form, "owner_membership_id"),
  });
  if (!parsed.success) fail(to, parsed.error.issues[0]?.path.includes("annual_target") ? "Enter the target for the year as a number." : parsed.error.issues[0]?.message ?? "Check the form.");
  const { error } = await office.supabase.from("strategy_kpis").insert({ ...parsed.data, org_id: office.org.id, created_by: office.user.id });
  if (error) fail(to, explain(error));
  revalidatePath(to);
  done(to, "KPI added. Its owner can now enter figures as often as they like.");
}

export async function deleteKpi(form: FormData) {
  const office = await requireOffice();
  const plan = str(form, "plan_id");
  const id = str(form, "id");
  if (!uuid.safeParse(id).success || !uuid.safeParse(plan).success) fail("/strategy", "That KPI was not found.");
  const { error, count } = await office.supabase.from("strategy_kpis").delete({ count: "exact" }).eq("id", id);
  if (error) fail(`/strategy/kpi/${id}`, explain(error));
  if (!count) fail(`/strategy/kpi/${id}`, "You can't remove that KPI.");
  revalidatePath(`/strategy/${plan}`);
  done(`/strategy/${plan}`, "KPI removed.");
}

export async function addEntry(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const parsed = z.object({
    kpi_id: uuid,
    entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date."),
    value: num,
    note: z.string().max(1000).nullable(),
  }).safeParse({ kpi_id: str(form, "kpi_id"), entry_date: str(form, "entry_date"), value: str(form, "value"), note: optional(form, "note") });
  if (!parsed.success) fail(to, parsed.error.issues[0]?.path.includes("value") ? "Enter the figure as a number." : parsed.error.issues[0]?.message ?? "Check the form.");
  const { error } = await office.supabase.from("strategy_kpi_entries").insert({ ...parsed.data, org_id: office.org.id, entered_by: office.user.id });
  if (error) fail(to, explain(error));
  revalidatePath(to);
  done(to, "Figure saved.");
}

export async function deleteEntry(form: FormData) {
  const office = await requireOffice();
  const to = back(form);
  const id = str(form, "id");
  if (!uuid.safeParse(id).success) fail(to, "That figure was not found.");
  const { error, count } = await office.supabase.from("strategy_kpi_entries").delete({ count: "exact" }).eq("id", id);
  if (error) fail(to, explain(error));
  if (!count) fail(to, "You can't remove that figure.");
  revalidatePath(to);
  done(to, "Figure removed.");
}

/** Month-by-month targets; an empty box uses the even spread. */
export async function setMonthlyTargets(form: FormData) {
  const office = await requireOffice();
  const kpi = str(form, "kpi_id");
  const to = `/strategy/kpi/${kpi}`;
  if (!uuid.safeParse(kpi).success) fail("/strategy", "That KPI was not found.");
  const rows: { kpi_id: string; org_id: string; month: number; target: number }[] = [];
  for (let month = 1; month <= 12; month++) {
    const raw = str(form, `m${month}`).replace(/[, ]/g, "");
    if (raw === "") continue;
    const target = Number(raw);
    if (!Number.isFinite(target)) fail(to, `The target for month ${month} is not a number.`);
    rows.push({ kpi_id: kpi, org_id: office.org.id, month, target });
  }
  const del = await office.supabase.from("strategy_kpi_targets").delete().eq("kpi_id", kpi);
  if (del.error) fail(to, explain(del.error));
  if (rows.length) {
    const { error } = await office.supabase.from("strategy_kpi_targets").insert(rows);
    if (error) fail(to, explain(error));
  }
  revalidatePath(to);
  done(to, rows.length ? "Monthly targets saved." : "Monthly targets cleared: the year's target is spread evenly.");
}

export async function setPlanLock(form: FormData) {
  const office = await requireOffice();
  const plan = str(form, "plan_id");
  const to = `/strategy/${plan}`;
  if (!uuid.safeParse(plan).success) fail("/strategy", "That plan was not found.");
  const lock = str(form, "lock") === "1";
  const { error } = await office.supabase.rpc("set_plan_lock", { p_plan: plan, p_locked: lock });
  if (error) fail(to, explain(error));
  revalidatePath(to);
  done(to, lock ? "Targets locked. Only you can change them now; everyone can still add figures." : "Targets unlocked for changes.");
}

/**
 * Upload a strategy: the group strategy (strategy managers), or a leader's own, which is read against the group
 * goals. The next review turns it into a draft of goals and KPIs that the person checks before it joins the plan.
 */
export async function uploadStrategy(form: FormData) {
  const office = await requireOffice();
  const BACK = "/strategy/upload";
  const manager = office.can("decisions.approve") || office.can("org.admin");
  const kind = str(form, "kind") === "master" && manager ? "master" : "cascade";
  const text = str(form, "text");
  const file = form.get("file");
  const upload = file instanceof File && file.size > 0 ? file : null;
  if (!upload && text.length < 50) fail(BACK, "Attach the strategy document, or paste its text (at least a few sentences).");
  if (text.length > 200000) fail(BACK, "The pasted text is too long. Attach it as a file instead.");
  const check = upload ? checkUpload(upload.name, upload.size) : null;
  if (check && !check.ok) fail(BACK, `${upload!.name}: ${check.error}`);
  const role = optional(form, "role_title");
  if (role && role.length > 120) fail(BACK, "Keep your role short, e.g. GCOO or MD South Africa.");

  let planId = optional(form, "plan_id");
  if (planId === "new") {
    if (!manager) fail(BACK, "Choose the plan your strategy belongs to.");
    const year = z.coerce.number().int().min(2000).max(2100).safeParse(str(form, "year"));
    if (!year.success) fail(BACK, "Enter the year this strategy is for.");
    const business = optional(form, "business_id");
    if (business && !office.businesses.some((b) => b.id === business)) fail(BACK, "That business was not found.");
    const { data, error } = await office.supabase.from("strategy_plans")
      .insert({ org_id: office.org.id, year: year.data, business_id: business, title: `Strategy ${year.data}`, created_by: office.user.id })
      .select("id").single<{ id: string }>();
    if (error || !data) fail(BACK, explain(error));
    planId = data.id;
  }
  if (!planId || !uuid.safeParse(planId).success) fail(BACK, "Choose the plan this strategy belongs to.");
  if (kind === "cascade") {
    const { count } = await office.supabase.from("strategy_objectives").select("id", { count: "exact", head: true }).eq("plan_id", planId);
    if (!count) fail(BACK, "The group strategy is not in this plan yet, so there is nothing to mirror. It needs to be uploaded and confirmed first.");
  }

  const name = upload ? upload.name : "";
  const title = (optional(form, "title") ?? (upload ? name.replace(/\.[^.]+$/, "") : role ? `${role} strategy` : kind === "master" ? "Group strategy" : "My strategy")).slice(0, 200);
  const path = upload ? `${office.org.id}/${planId}/${randomUUID().slice(0, 8)}-${safeFileName(name)}` : null;
  const contentText = upload ? (check!.ok && check!.isText ? (await upload.text()).slice(0, 200000) : text || null) : text;
  const { data, error } = await office.supabase.from("strategy_documents").insert({
    org_id: office.org.id, plan_id: planId, membership_id: office.membership.id, kind, title: title.length >= 2 ? title : "Strategy",
    role_title: role, file_name: upload ? name.slice(0, 255) : null, mime: check?.ok ? check.mime : null, size_bytes: upload?.size ?? null,
    storage_path: path, content_text: contentText,
  }).select("id").single<{ id: string }>();
  if (error || !data) fail(BACK, explain(error));
  if (upload && path && check?.ok) {
    const up = await office.supabase.storage.from("strategy-docs").upload(path, upload, { contentType: check.mime, upsert: false });
    if (up.error) {
      await office.supabase.from("strategy_documents").delete().eq("id", data.id);
      fail(BACK, `The upload failed: ${up.error.message}`);
    }
  }
  revalidatePath("/strategy");
  redirect(`/strategy/documents/${data.id}?notice=${encodeURIComponent("Uploaded. The Executive Assistant reads it at the next review and drafts the goals and KPIs for you to check.")}`);
}

export async function confirmStrategyDraft(form: FormData) {
  const office = await requireOffice();
  const id = str(form, "id");
  if (!uuid.safeParse(id).success) fail("/strategy", "That strategy document was not found.");
  const to = `/strategy/documents/${id}`;
  const count = Number(str(form, "count"));
  const keep = new Set(form.getAll("keep").map((v) => Number(v)));
  const skip = Array.from({ length: Number.isInteger(count) && count > 0 && count <= 60 ? count : 0 }, (_, i) => i).filter((i) => !keep.has(i));
  const { data, error } = await office.supabase.rpc("confirm_strategy_draft", { p_document: id, p_skip: skip });
  if (error) fail(to, explain(error));
  const { data: doc } = await office.supabase.from("strategy_documents").select("plan_id").eq("id", id).single<{ plan_id: string }>();
  revalidatePath("/strategy");
  done(doc ? `/strategy/${doc.plan_id}` : to, `${data} ${data === 1 ? "goal" : "goals"} added to the plan, with their KPIs. Owners can now enter figures.`);
}

export async function redoStrategyDraft(form: FormData) {
  const office = await requireOffice();
  const id = str(form, "id");
  if (!uuid.safeParse(id).success) fail("/strategy", "That strategy document was not found.");
  const to = `/strategy/documents/${id}`;
  const { error } = await office.supabase.rpc("redo_strategy_draft", { p_document: id });
  if (error) fail(to, explain(error));
  revalidatePath(to);
  done(to, "A fresh draft will be made at the next review.");
}

export async function deleteStrategyDocument(form: FormData) {
  const office = await requireOffice();
  const id = str(form, "id");
  if (!uuid.safeParse(id).success) fail("/strategy", "That strategy document was not found.");
  const { data: doc } = await office.supabase.from("strategy_documents").select("storage_path, status").eq("id", id).maybeSingle<{ storage_path: string | null; status: string }>();
  if (!doc) fail("/strategy/upload", "That strategy document was not found.");
  if (doc.storage_path) await office.supabase.storage.from("strategy-docs").remove([doc.storage_path]);
  const { error, count } = await office.supabase.from("strategy_documents").delete({ count: "exact" }).eq("id", id);
  if (error || !count) fail(`/strategy/documents/${id}`, explain(error) || "You can't remove that document.");
  revalidatePath("/strategy");
  done("/strategy/upload", doc.status === "confirmed" ? "Document removed. The goals it added stay in the plan." : "Document removed.");
}
