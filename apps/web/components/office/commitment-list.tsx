import Link from "next/link";
import { Badge, EmptyState } from "@/components/ui/card";
import { formatDate } from "@/lib/utils";

export type CommitmentRow = {
  id: string;
  direction: "mine" | "theirs";
  description: string;
  counterpart: string | null;
  due_date: string | null;
  status: "open" | "done" | "cancelled";
  detected_by: "manual" | "ai";
  matter_id: string | null;
  business_id: string | null;
};

export const COMMITMENT_COLUMNS = "id, direction, description, counterpart, due_date, status, detected_by, matter_id, business_id";

/** Promises, with buttons to mark them kept, cancel or reopen. */
export function CommitmentList({
  items,
  today,
  back,
  onStatus,
  businessName,
  showMatterLink = true,
  empty,
}: {
  items: CommitmentRow[];
  today: string;
  back: string;
  onStatus: (form: FormData) => Promise<void>;
  businessName: (id: string | null) => string | null;
  showMatterLink?: boolean;
  empty: string;
}) {
  if (items.length === 0) return <EmptyState title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {items.map((c) => {
        const overdue = c.status === "open" && c.due_date !== null && c.due_date < today;
        const biz = businessName(c.business_id);
        return (
          <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className={`text-sm ${c.status === "open" ? "text-ink" : "text-muted line-through"}`}>{c.description}</p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                {c.counterpart ? <span>{c.direction === "mine" ? `To ${c.counterpart}` : `From ${c.counterpart}`}</span> : null}
                {c.due_date ? <span className={overdue ? "font-medium text-danger" : ""}>Due {formatDate(c.due_date)}</span> : null}
                {overdue ? <Badge tone="bad">Overdue</Badge> : null}
                {c.detected_by === "ai" ? <Badge tone="gold">Found by your assistant</Badge> : null}
                {biz ? <span>{biz}</span> : null}
                {showMatterLink && c.matter_id ? <Link href={`/matters/${c.matter_id}`} className="underline">Open matter</Link> : null}
              </p>
            </div>
            <div className="flex gap-1">
              {(c.status === "open" ? (["done", "cancelled"] as const) : (["open"] as const)).map((s) => (
                <form key={s} action={onStatus}>
                  <input type="hidden" name="id" value={c.id} />
                  <input type="hidden" name="status" value={s} />
                  <input type="hidden" name="back" value={back} />
                  <button type="submit" className="rounded-md border border-line px-3 py-2 text-sm sm:px-2 sm:py-1 sm:text-xs hover:bg-navy-50">
                    {s === "done" ? (c.direction === "mine" ? "Kept" : "Received") : s === "cancelled" ? "Drop" : "Reopen"}
                  </button>
                </form>
              ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
