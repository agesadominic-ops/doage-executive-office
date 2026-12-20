export const DOC_STATUS: Record<string, { label: string; tone: "neutral" | "good" | "warn" | "bad" | "gold" }> = {
  waiting: { label: "Being read", tone: "neutral" },
  drafted: { label: "Draft ready to check", tone: "gold" },
  confirmed: { label: "In the plan", tone: "good" },
  failed: { label: "Could not be read", tone: "bad" },
};

export type DraftKpi = { name: string; unit: "number" | "currency" | "percent"; currency: string | null; annual_target: number; aggregation: string; direction: string; frequency: string };
export type DraftGoal = {
  index: number;
  title: string;
  description: string | null;
  level: string;
  parentId: string | null;
  parentIndex: number | null;
  alignment: "aligned" | "partial" | "not_aligned" | null;
  note: string | null;
  kpis: DraftKpi[];
};
export type Draft = { summary: string | null; score: number | null; gaps: string[]; goals: DraftGoal[] };

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Reads the review's draft defensively: anything malformed is dropped rather than shown. */
export function readDraft(raw: unknown): Draft {
  const d = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const goals = (Array.isArray(d.objectives) ? d.objectives : []).map((o, index): DraftGoal | null => {
    if (!o || typeof o !== "object") return null;
    const g = o as Record<string, unknown>;
    const title = text(g.title);
    if (!title) return null;
    const alignment = g.alignment === "aligned" || g.alignment === "partial" || g.alignment === "not_aligned" ? g.alignment : null;
    const kpis = (Array.isArray(g.kpis) ? g.kpis : []).flatMap((k): DraftKpi[] => {
      if (!k || typeof k !== "object") return [];
      const r = k as Record<string, unknown>;
      const name = text(r.name);
      if (!name || typeof r.annual_target !== "number") return [];
      const unit = r.unit === "currency" || r.unit === "percent" ? r.unit : "number";
      return [{ name, unit, currency: unit === "currency" ? text(r.currency) ?? "KES" : null, annual_target: r.annual_target,
        aggregation: text(r.aggregation) ?? "sum", direction: text(r.direction) ?? "up", frequency: text(r.frequency) ?? "monthly" }];
    });
    return {
      index, title, description: text(g.description), level: text(g.level) ?? "exco",
      parentId: text(g.parent_objective_id), parentIndex: typeof g.parent_index === "number" ? g.parent_index : null,
      alignment, note: text(g.alignment_note), kpis,
    };
  }).filter((g): g is DraftGoal => g !== null);
  return {
    summary: text(d.summary),
    score: typeof d.score === "number" ? Math.max(0, Math.min(100, Math.round(d.score))) : null,
    gaps: (Array.isArray(d.gaps) ? d.gaps : []).map(text).filter((g): g is string => g !== null),
    goals,
  };
}

export const ALIGNMENT: Record<string, { label: string; tone: "good" | "warn" | "bad" }> = {
  aligned: { label: "Mirrors the group strategy", tone: "good" },
  partial: { label: "Partly aligned", tone: "warn" },
  not_aligned: { label: "Supports no group goal", tone: "bad" },
};
