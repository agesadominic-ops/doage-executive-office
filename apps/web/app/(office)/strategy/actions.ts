"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { done, explain, fail, optional, str } from "@/lib/actions";
import { requireOffice } from "@/lib/context";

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
