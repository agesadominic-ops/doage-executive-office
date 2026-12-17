export const ISSUE_STATUSES = ["open", "in_progress", "blocked", "resolved", "closed"] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];
export const ISSUE_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type IssuePriority = (typeof ISSUE_PRIORITIES)[number];

export const STATUS_LABEL: Record<IssueStatus, string> = {
  open: "Open", in_progress: "In progress", blocked: "Blocked", resolved: "Resolved", closed: "Closed",
};
export const STATUS_TONE: Record<IssueStatus, "neutral" | "good" | "warn" | "bad" | "gold"> = {
  open: "gold", in_progress: "neutral", blocked: "bad", resolved: "good", closed: "neutral",
};
export const PRIORITY_TONE: Record<IssuePriority, "neutral" | "good" | "warn" | "bad" | "gold"> = {
  low: "neutral", normal: "neutral", high: "warn", urgent: "bad",
};

export const isOpenStatus = (s: string) => s === "open" || s === "in_progress" || s === "blocked";

export type Assignee =
  | { kind: "member"; membershipId: string }
  | { kind: "external"; name: string | null; email: string | null; company: string | null }
  | { kind: "none" };

/**
 * Reads the assignee from a form: `assignee` is "", "external" or a team member's membership id.
 * An outside party needs at least a name or an email.
 */
export function parseAssignee(get: (key: string) => string, memberIds: string[]): Assignee | { error: string } {
  const choice = get("assignee");
  if (!choice) return { kind: "none" };
  if (choice === "external") {
    const name = get("assignee_name") || null;
    const email = get("assignee_email").toLowerCase() || null;
    const company = get("assignee_company") || null;
    if (!name && !email) return { error: "Give the outside person's name or email." };
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "That email address does not look right." };
    return { kind: "external", name, email, company };
  }
  if (!memberIds.includes(choice)) return { error: "Choose someone from the list." };
  return { kind: "member", membershipId: choice };
}

export function assigneeColumns(a: Assignee) {
  return {
    assignee_membership_id: a.kind === "member" ? a.membershipId : null,
    assignee_name: a.kind === "external" ? a.name : null,
    assignee_email: a.kind === "external" ? a.email : null,
    assignee_company: a.kind === "external" ? a.company : null,
  };
}

/** Overdue when still open and the due date (a calendar day) is before today. */
export function isOverdue(status: string, due: string | null, today: string) {
  return Boolean(due) && isOpenStatus(status) && (due as string) < today;
}
