/** Pending Matters Register statuses, in the order of the brief (section 4). */
export const MATTER_STATUSES = [
  "new",
  "awaiting_my_response",
  "awaiting_external_response",
  "in_progress",
  "delegated",
  "overdue",
  "resolved",
  "closed",
] as const;
export type MatterStatus = (typeof MATTER_STATUSES)[number];

export const MATTER_STATUS_LABELS: Record<MatterStatus, string> = {
  new: "New",
  awaiting_my_response: "Awaiting my response",
  awaiting_external_response: "Awaiting external response",
  in_progress: "In progress",
  delegated: "Delegated",
  overdue: "Overdue",
  resolved: "Resolved",
  closed: "Closed",
};

/** Statuses that still need something from someone. */
export const OPEN_MATTER_STATUSES: readonly MatterStatus[] = MATTER_STATUSES.filter((s) => s !== "resolved" && s !== "closed");

/** Matters that need the executive's own action first: overdue, then replies owed, then new. */
export function matterUrgency(status: MatterStatus): number {
  return { overdue: 0, awaiting_my_response: 1, new: 2, in_progress: 3, delegated: 4, awaiting_external_response: 5, resolved: 6, closed: 7 }[status];
}

/** Days someone has been waiting, counted from the last activity on the matter. */
export function daysWaiting(lastActivityIso: string, now = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - new Date(lastActivityIso).getTime()) / 86_400_000));
}
