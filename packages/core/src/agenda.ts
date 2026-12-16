export const ACTION_STATUSES = ["open", "in_progress", "blocked", "done", "cancelled"] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];
export const ACTION_PRIORITIES = ["low", "normal", "high", "critical"] as const;
export type ActionPriority = (typeof ACTION_PRIORITIES)[number];

export type AgendaItem = { status: ActionStatus; due_date: string | null; owner_membership_id: string | null; owner_label: string | null };

/** An open item is overdue when its due date is before today (dates compared as YYYY-MM-DD in the user's zone). */
export function isOverdue(item: Pick<AgendaItem, "status" | "due_date">, today: string): boolean {
  return item.due_date !== null && item.due_date < today && (item.status === "open" || item.status === "in_progress" || item.status === "blocked");
}

/** The Chief of Staff rule: every open action needs an owner and a deadline. */
export function agendaGaps(item: AgendaItem): Array<"owner" | "deadline"> {
  if (item.status === "done" || item.status === "cancelled") return [];
  const gaps: Array<"owner" | "deadline"> = [];
  if (!item.owner_membership_id && !item.owner_label) gaps.push("owner");
  if (!item.due_date) gaps.push("deadline");
  return gaps;
}

/** Today's date as YYYY-MM-DD in a given IANA time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
