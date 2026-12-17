import "server-only";
import { todayIn } from "@doage/core";
import type { Office } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { QUARTERS, quarterOf, rollUp, type Kpi, type Month, type Objective, type Status } from "@/lib/strategy";

export type Plan = { id: string; org_id: string; business_id: string | null; year: number; title: string; theme: string | null; status: "draft" | "active" | "closed"; created_by: string | null; locked_at: string | null };
export type View = "month" | "quarter" | "year";
export type KpiResult = { target: number | null; actual: number | null; ratio: number | null; entries: number; status: Status };

/** Where the plan's year stands today: the current month and how much of it has gone. */
export function position(year: number, timeZone: string) {
  const today = todayIn(timeZone);
  const [y, mo, d] = today.split("-").map(Number) as [number, number, number];
  if (year < y) return { month: 12, part: 1, today };
  if (year > y) return { month: 1, part: 0, today };
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { month: mo, part: d / days, today };
}

/** The months a view covers, with the current month's target counted for the days gone (for totals). */
export function monthsFor(kpi: Kpi, months: Month[], view: View, at: { month: number; part: number }) {
  const range = view === "month" ? [at.month] : view === "quarter" ? QUARTERS[quarterOf(at.month) - 1]!.filter((m) => m <= at.month) : Array.from({ length: at.month }, (_, i) => i + 1);
  return months
    .filter((m) => range.includes(m.month))
    .map((m) => (m.month === at.month && kpi.aggregation === "sum" && m.target !== null ? { ...m, target: m.target * at.part } : m));
}

export async function loadPlan(office: Office, id: string) {
  const db = office.supabase;
  const { data: plan } = await db.from("strategy_plans").select("id, org_id, business_id, year, title, theme, status, created_by, locked_at").eq("id", id).maybeSingle<Plan>();
  if (!plan) return null;
  const [{ data: objectives }, { data: kpis }, { data: monthRows }, people] = await Promise.all([
    db.from("strategy_objectives").select("id, parent_id, level, title, description, owner_membership_id, weight, position").eq("plan_id", id).order("position").order("created_at").returns<Objective[]>(),
    db.from("strategy_kpis").select("id, objective_id, name, unit, currency, direction, aggregation, baseline, annual_target, frequency, owner_membership_id, status").eq("plan_id", id).order("created_at").returns<Kpi[]>(),
    db.rpc("strategy_kpi_months", { p_plan: id }),
    listPeople(office),
  ]);
  const byKpi = new Map<string, Month[]>();
  type MonthRow = { kpi_id: string; month: number; target: number | null; actual: number | null; entries: number };
  for (const r of (monthRows ?? []) as MonthRow[]) {
    const list = byKpi.get(r.kpi_id) ?? [];
    list.push({ month: r.month, target: r.target === null ? null : Number(r.target), actual: r.actual === null ? null : Number(r.actual), entries: r.entries });
    byKpi.set(r.kpi_id, list);
  }
  for (const list of byKpi.values()) list.sort((a, b) => a.month - b.month);
  const normal = (kpis ?? []).map((k) => ({ ...k, baseline: Number(k.baseline), annual_target: Number(k.annual_target) }));
  const names = new Map(people.map((p) => [p.membershipId, p.name]));
  // Once the targets are locked, only the owner can change goals, KPIs and targets (migration 0035).
  const open = !plan.locked_at || office.can("org.owner");
  const manager = open && (office.can("decisions.approve") || office.can("org.admin"));
  return { open, plan, objectives: objectives ?? [], kpis: normal, months: byKpi, people: people.filter((p) => p.status === "active"), names, manager };
}

export function results(kpis: Kpi[], months: Map<string, Month[]>, view: View, at: { month: number; part: number }) {
  const out = new Map<string, KpiResult>();
  for (const k of kpis) out.set(k.id, rollUp(k, monthsFor(k, months.get(k.id) ?? [], view, at)));
  return out;
}
