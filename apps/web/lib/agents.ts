import { nextReview as nextReviewAt } from "./decisions";

export const AGENT_KEYS = [
  "chief_of_staff", "strategy", "operations", "sales", "business_development", "finance", "marketing",
  "research", "delivery", "customer_success", "risk_compliance", "investment", "people", "productivity",
] as const;
export type AgentKey = (typeof AGENT_KEYS)[number];
export const isAgentKey = (v: unknown): v is AgentKey => typeof v === "string" && (AGENT_KEYS as readonly string[]).includes(v);

export const AGENT_TASK_STATUSES = {
  queued: { label: "Waiting for the next review", tone: "gold" },
  working: { label: "Being worked on", tone: "neutral" },
  needs_input: { label: "Needs your input", tone: "warn" },
  done: { label: "Done", tone: "good" },
  cancelled: { label: "Cancelled", tone: "neutral" },
} as const;
export type AgentTaskStatus = keyof typeof AGENT_TASK_STATUSES;

export type Recommendation = { title: string; rationale?: string; evidence?: string; owner?: string; due_date?: string };

/** Recommendations arrive from the review as JSON; keep only well-formed ones. */
export function readRecommendations(v: unknown): Recommendation[] {
  if (!Array.isArray(v)) return [];
  return v.filter((r): r is Recommendation => Boolean(r) && typeof r === "object" && typeof (r as Recommendation).title === "string" && (r as Recommendation).title.trim().length > 0)
    .map((r) => ({ title: r.title, rationale: str(r.rationale), evidence: str(r.evidence), owner: str(r.owner), due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(r.due_date ?? "")) ? r.due_date : undefined }));
}
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);

export function readTextList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
}

/** When the scheduled review next runs (06:43, 12:43, 17:43 in Nairobi), as a time in the person's zone. */
export function nextReview(timeZone = "Africa/Nairobi", now = new Date()) {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(nextReviewAt(now));
}
