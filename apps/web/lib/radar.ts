export const CATEGORIES = {
  overdue_matter: "Overdue matter",
  unanswered_email: "Unanswered email",
  missed_follow_up: "Follow-up due",
  overdue_commitment: "Promise overdue",
  overdue_task: "Overdue task",
  delayed_project: "Delayed project",
  stalled_deal: "Stalled deal",
  declining_pipeline: "Falling pipeline",
  unpaid_invoice: "Unpaid invoice",
  contract_deadline: "Contract date",
  budget_overrun: "Spending up",
  customer_complaint: "Customer complaint",
  high_risk: "High risk",
  partnership: "Partnership",
  distribution: "Distribution channel",
  new_market: "New market",
  investor: "Investor",
  customer: "Potential customer",
  acquisition: "Acquisition or joint venture",
  commercial: "Commercial opportunity",
  closing_deal: "Deal closing soon",
} as const;
export type Category = keyof typeof CATEGORIES;

export const IMPORTANCE = {
  critical: { label: "Critical", tone: "bad", rank: 0 },
  high: { label: "High", tone: "warn", rank: 1 },
  medium: { label: "Medium", tone: "gold", rank: 2 },
  low: { label: "Low", tone: "neutral", rank: 3 },
} as const;
export type Importance = keyof typeof IMPORTANCE;

export const SIGNAL_STATUSES = {
  open: "New",
  acknowledged: "Seen",
  actioned: "Acted on",
  dismissed: "Dismissed",
  cleared: "Resolved itself",
} as const;
export type SignalStatus = keyof typeof SIGNAL_STATUSES;

export type SourceType = "matter" | "commitment" | "action_item" | "project" | "deal" | "business" | "risk" | "document" | "none";

/** Where a person can see the record a signal came from. */
export function sourceLink(type: SourceType, id: string | null, businessSlug: string | null): { href: string; label: string } | null {
  switch (type) {
    case "matter": return id ? { href: `/matters/${id}`, label: "Open the matter" } : null;
    case "commitment": return { href: "/office", label: "Open My office" };
    case "action_item": return { href: "/agenda", label: "Open the agenda" };
    case "document": return id ? { href: `/knowledge/files/${id}`, label: "Open the document" } : null;
    case "project": case "deal": case "risk": case "business":
      return businessSlug ? { href: `/businesses/${businessSlug}`, label: "Open the business" } : null;
    default: return null;
  }
}

export const SOURCE_NAMES: Record<SourceType, string> = {
  matter: "Pending matters",
  commitment: "Commitments register",
  action_item: "Agenda",
  project: "Projects",
  deal: "Sales pipeline",
  business: "Business records",
  risk: "Risk register",
  document: "Knowledge Centre",
  none: "Executive Assistant review",
};

/** Most important first, then most recent. */
export function sortSignals<T extends { importance: Importance; last_seen_at: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => IMPORTANCE[a.importance].rank - IMPORTANCE[b.importance].rank || b.last_seen_at.localeCompare(a.last_seen_at));
}
