export const SEATS = {
  chief_of_staff: { name: "Chief of Staff", focus: "Overall judgement, timing and what the decision depends on" },
  finance: { name: "Finance", focus: "Cost, cash flow, return and affordability" },
  legal_risk: { name: "Legal and risk", focus: "Contracts, compliance (including the Kenya Data Protection Act) and exposure" },
  operations: { name: "Operations", focus: "Delivery, people's capacity and execution" },
  strategy: { name: "Strategy", focus: "Fit with the portfolio's goals and the alternatives" },
  people: { name: "People", focus: "Staff, partners and relationships affected" },
  communications: { name: "Communications", focus: "Reputation and how it will be explained" },
} as const;
export type Seat = keyof typeof SEATS;

export const STANCES = {
  support: { label: "Supports", tone: "good" },
  support_with_conditions: { label: "Supports with conditions", tone: "gold" },
  oppose: { label: "Opposes", tone: "bad" },
  need_more_information: { label: "Needs more information", tone: "warn" },
} as const;
export type Stance = keyof typeof STANCES;

export const DECISION_STATUSES = {
  draft: { label: "Draft", tone: "neutral" },
  in_review: { label: "With the committee", tone: "gold" },
  approved: { label: "Approved", tone: "good" },
  rejected: { label: "Rejected", tone: "bad" },
  deferred: { label: "Deferred", tone: "warn" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
  noted: { label: "Done", tone: "good" },
} as const;
export type DecisionStatus = keyof typeof DECISION_STATUSES;

export type DecisionOption = { label: string; detail?: string };

/** One option per line; "Label: detail" splits a line into a label and its detail. */
export function parseOptions(text: string): DecisionOption[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((l) => l.length > 0)
    .map((l) => {
      const i = l.indexOf(":");
      if (i > 1 && i < 120) return { label: l.slice(0, i).trim(), detail: l.slice(i + 1).trim() || undefined };
      return { label: l };
    })
    .map((o) => ({ label: o.label.slice(0, 200), ...(o.detail ? { detail: o.detail.slice(0, 1000) } : {}) }));
}

export function optionsToText(options: DecisionOption[]) {
  return options.map((o) => (o.detail ? `${o.label}: ${o.detail}` : o.label)).join("\n");
}

/** How the committee leans: votes per option and stance counts. */
export function tally(opinions: Array<{ stance: Stance; recommended_option: number | null }>, optionCount: number) {
  const votes = Array.from({ length: optionCount }, () => 0);
  const stances: Record<Stance, number> = { support: 0, support_with_conditions: 0, oppose: 0, need_more_information: 0 };
  for (const o of opinions) {
    stances[o.stance] += 1;
    if (o.recommended_option !== null && o.recommended_option >= 0 && o.recommended_option < optionCount) votes[o.recommended_option] = (votes[o.recommended_option] ?? 0) + 1;
  }
  const top = Math.max(0, ...votes);
  const leading = top === 0 ? null : votes.filter((v) => v === top).length > 1 ? null : votes.indexOf(top);
  return { votes, stances, leading };
}

/** A short title from the first line of what someone wrote: up to 80 characters, cut at a word. */
export function titleFrom(text: string) {
  const first = text.trim().split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? "";
  const sentence = first.split(/(?<=[.?!])\s/)[0] ?? first;
  const line = sentence.length >= 3 ? sentence : first;
  if (line.length <= 80) return line.length >= 3 ? line : "Request for the committee";
  const cut = line.slice(0, 80);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).replace(/[,;:\s]+$/, "")}…`;
}

/** When the committee's next scheduled review runs, in Nairobi time. */
export function nextReview(now = new Date()) {
  const slots = [[3, 43], [9, 43], [14, 43]]; // UTC; 06:43, 12:43 and 17:43 in Nairobi
  for (const [h, m] of slots) {
    const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h!, m!));
    if (t > now) return t;
  }
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 3, 43));
}
