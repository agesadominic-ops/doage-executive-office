import Link from "next/link";
import { MATTER_STATUSES, MATTER_STATUS_LABELS, daysWaiting, type MatterStatus } from "@doage/core";
import { Badge, EmptyState } from "@/components/ui/card";
import { cn, formatDate } from "@/lib/utils";

export type MatterRow = {
  id: string;
  title: string;
  status: MatterStatus;
  business_id: string | null;
  counterpart_name: string | null;
  counterpart_address: string | null;
  summary: string | null;
  reason: string | null;
  detected_by: "manual" | "rules" | "ai";
  due_date: string | null;
  last_activity_at: string;
  last_message_id: string | null;
  delegated_to_membership_id: string | null;
  triage: "needs_reply" | "fyi" | "noise" | null;
};

export const MATTER_COLUMNS =
  "id, title, status, business_id, counterpart_name, counterpart_address, summary, reason, detected_by, due_date, last_activity_at, last_message_id, delegated_to_membership_id, triage";

const tone: Record<MatterStatus, "neutral" | "good" | "warn" | "bad" | "gold"> = {
  new: "gold",
  awaiting_my_response: "warn",
  awaiting_external_response: "neutral",
  in_progress: "neutral",
  delegated: "neutral",
  overdue: "bad",
  resolved: "good",
  closed: "good",
};

export function MatterStatusBadge({ status }: { status: MatterStatus }) {
  return <Badge tone={tone[status]}>{MATTER_STATUS_LABELS[status]}</Badge>;
}

export function MatterList({ items, businessName, personName, people, onStatus, back, compact = false, empty }: {
  items: MatterRow[];
  businessName: (id: string | null) => string | null;
  personName: (id: string | null) => string | null;
  people: Array<{ membershipId: string; name: string }>;
  onStatus: (form: FormData) => Promise<void>;
  back: string;
  compact?: boolean;
  empty?: string;
}) {
  if (items.length === 0) return <EmptyState title={empty ?? "No matters here"} />;
  const now = new Date();
  return (
    <ul className="divide-y divide-line">
      {items.map((m) => {
        const waited = daysWaiting(m.last_activity_at, now);
        const who = m.counterpart_name || m.counterpart_address;
        return (
          <li key={m.id} className="relative flex flex-wrap items-start justify-between gap-3 py-3.5 sm:py-3">
            <div className="min-w-0 flex-1">
              <Link href={`/matters/${m.id}`} className="text-[15px] font-medium text-ink after:absolute after:inset-0 hover:underline sm:text-sm sm:after:hidden">{m.title}</Link>
              <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                {who ? <span>{who}</span> : null}
                <span>{businessName(m.business_id) ?? "No business"}</span>
                <span className={cn(waited >= 3 && m.status !== "resolved" && m.status !== "closed" && "font-medium text-warning")}>
                  {waited === 0 ? "Today" : `${waited} day${waited === 1 ? "" : "s"} ago`}
                </span>
                {m.due_date ? <span className={cn(m.status === "overdue" && "font-medium text-danger")}>Due {formatDate(m.due_date)}</span> : null}
                {m.status === "delegated" ? <span>To {personName(m.delegated_to_membership_id) ?? "someone"}</span> : null}
              </p>
              {!compact && m.summary ? <p className="mt-1 line-clamp-2 text-xs text-ink/80">{m.summary}</p> : null}
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <MatterStatusBadge status={m.status} />
                {m.triage === "fyi" ? <Badge>For information</Badge> : null}
                {m.triage === "noise" ? <Badge>No reply needed</Badge> : null}
                {m.reason ? <span className="text-xs text-muted">{m.detected_by === "rules" ? `Flagged by rules: ${m.reason.toLowerCase()}` : m.reason}</span> : null}
              </div>
            </div>
            <form action={onStatus} className="hidden flex-wrap items-center gap-1 sm:flex">
              <input type="hidden" name="id" value={m.id} />
              <input type="hidden" name="back" value={back} />
              <label className="sr-only" htmlFor={`ms-${m.id}`}>Status</label>
              <select id={`ms-${m.id}`} name="status" defaultValue={m.status} className="h-10 sm:h-8 rounded-md border border-line bg-white px-2 text-xs">
                {MATTER_STATUSES.map((s) => <option key={s} value={s}>{MATTER_STATUS_LABELS[s]}</option>)}
              </select>
              {people.length > 1 ? (
                <>
                  <label className="sr-only" htmlFor={`md-${m.id}`}>Delegate to</label>
                  <select id={`md-${m.id}`} name="delegate" defaultValue={m.delegated_to_membership_id ?? ""} className="h-10 sm:h-8 max-w-40 sm:max-w-32 rounded-md border border-line bg-white px-2 text-xs">
                    <option value="">Delegate to…</option>
                    {people.map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}</option>)}
                  </select>
                </>
              ) : null}
              <button type="submit" className="h-10 sm:h-8 rounded-md border border-line px-2 text-xs hover:bg-navy-50">Save</button>
            </form>
          </li>
        );
      })}
    </ul>
  );
}
