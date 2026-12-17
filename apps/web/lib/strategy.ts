/** Annual strategy roll-ups: the same rules as public.strategy_kpi_progress in migration 0034. */

export type Level = "board" | "ceo" | "exco" | "department" | "individual";
export type Status = "no_data" | "on_track" | "at_risk" | "off_track";
export type Aggregation = "sum" | "average" | "last";

export const LEVELS: { key: Level; label: string; short: string }[] = [
  { key: "board", label: "Board", short: "Board" },
  { key: "ceo", label: "CEO", short: "CEO" },
  { key: "exco", label: "Executive committee", short: "Exco" },
  { key: "department", label: "Department", short: "Dept" },
  { key: "individual", label: "Individual", short: "Me" },
];

export const STATUS_LABEL: Record<Status, string> = {
  no_data: "No figures yet",
  on_track: "On track",
  at_risk: "Slipping",
  off_track: "Behind",
};

export type Month = { month: number; target: number | null; actual: number | null; entries: number };

export type Kpi = {
  id: string;
  objective_id: string;
  name: string;
  unit: "number" | "currency" | "percent";
  currency: string | null;
  direction: "up" | "down";
  aggregation: Aggregation;
  baseline: number;
  annual_target: number;
  frequency: "daily" | "weekly" | "monthly";
  owner_membership_id: string | null;
  status: Status;
};

export type Objective = {
  id: string;
  parent_id: string | null;
  level: Level;
  title: string;
  description: string | null;
  owner_membership_id: string | null;
  weight: number;
  position: number;
};

export function statusOf(ratio: number | null, hasData: boolean): Status {
  if (!hasData || ratio === null || Number.isNaN(ratio)) return "no_data";
  if (ratio >= 0.95) return "on_track";
  if (ratio >= 0.8) return "at_risk";
  return "off_track";
}

/** Achieved against target, where more is better or less is better. */
export function ratioOf(actual: number | null, target: number | null, direction: "up" | "down"): number | null {
  if (actual === null || target === null) return null;
  if (direction === "up") return target === 0 ? (actual >= 0 ? 1 : 0) : actual / target;
  if (actual <= 0) return 1;
  if (target <= 0) return 0;
  return target / actual;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const avg = (xs: number[]) => (xs.length ? sum(xs) / xs.length : null);

/** Rolls months together the way the KPI adds up: totals, averages or the latest level. */
export function rollUp(kpi: Pick<Kpi, "aggregation" | "direction">, months: Month[]) {
  const withData = months.filter((m) => m.actual !== null);
  const targets = months.map((m) => m.target).filter((t): t is number => t !== null);
  let target: number | null;
  let actual: number | null;
  if (kpi.aggregation === "sum") {
    target = targets.length ? sum(targets) : null;
    actual = withData.length ? sum(withData.map((m) => m.actual as number)) : null;
  } else if (kpi.aggregation === "average") {
    target = avg(targets);
    actual = avg(withData.map((m) => m.actual as number));
  } else {
    target = months.length ? months[months.length - 1]!.target : null;
    actual = withData.length ? withData[withData.length - 1]!.actual : null;
  }
  const ratio = ratioOf(actual, target, kpi.direction);
  const entries = sum(months.map((m) => m.entries));
  return { target, actual, ratio, entries, status: statusOf(ratio, entries > 0) };
}

export const QUARTERS = [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]] as const;

export function quarterOf(month: number) {
  return Math.floor((month - 1) / 3) + 1;
}

/** Progress of a goal: the weighted average of its KPIs and the goals under it, each capped at 100%. */
export function objectiveProgress(
  objectiveId: string,
  objectives: Objective[],
  kpis: Kpi[],
  kpiRatio: Map<string, number | null>,
): number | null {
  const parts: { value: number; weight: number }[] = [];
  for (const k of kpis.filter((k) => k.objective_id === objectiveId)) {
    const r = kpiRatio.get(k.id);
    if (r !== null && r !== undefined) parts.push({ value: Math.min(r, 1), weight: 1 });
  }
  for (const child of objectives.filter((o) => o.parent_id === objectiveId)) {
    const r = objectiveProgress(child.id, objectives, kpis, kpiRatio);
    if (r !== null) parts.push({ value: r, weight: Number(child.weight) || 1 });
  }
  if (!parts.length) return null;
  const w = sum(parts.map((p) => p.weight));
  return sum(parts.map((p) => p.value * p.weight)) / w;
}

/** Whole-plan progress: the weighted average of its top-level goals. */
export function planProgress(objectives: Objective[], kpis: Kpi[], kpiRatio: Map<string, number | null>) {
  const parts = objectives
    .filter((o) => o.parent_id === null)
    .map((o) => ({ value: objectiveProgress(o.id, objectives, kpis, kpiRatio), weight: Number(o.weight) || 1 }))
    .filter((p): p is { value: number; weight: number } => p.value !== null);
  if (!parts.length) return null;
  return sum(parts.map((p) => p.value * p.weight)) / sum(parts.map((p) => p.weight));
}

/** True when this person may change the goal: a strategy manager, or the owner of it or of any goal above it. */
export function canEditObjective(objectiveId: string, objectives: Objective[], me: string, manager: boolean) {
  if (manager) return true;
  const byId = new Map(objectives.map((o) => [o.id, o]));
  let cur = byId.get(objectiveId);
  for (let guard = 0; cur && guard < 50; guard++) {
    if (cur.owner_membership_id === me) return true;
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
  }
  return false;
}

export function formatFigure(value: number | null, unit: Kpi["unit"], currency: string | null) {
  if (value === null) return "–";
  const rounded = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  const text = rounded.toLocaleString("en-GB");
  if (unit === "percent") return `${text}%`;
  if (unit === "currency") return `${currency ?? ""} ${text}`.trim();
  return text;
}

export const pct = (ratio: number | null) => (ratio === null ? "–" : `${Math.round(ratio * 100)}%`);
