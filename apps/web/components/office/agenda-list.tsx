import { agendaGaps, isOverdue, ACTION_STATUSES, type ActionStatus } from "@doage/core";
import { Badge, EmptyState } from "@/components/ui/card";
import { formatDate, cn } from "@/lib/utils";
import { labelFor } from "@/lib/portfolio";

export type AgendaRow = {
  id: string;
  title: string;
  description: string | null;
  status: ActionStatus;
  priority: string;
  due_date: string | null;
  owner_membership_id: string | null;
  owner_label: string | null;
  business_id: string | null;
};

export function AgendaList({ items, today, ownerName, businessName, onStatus, back, canManage }: {
  items: AgendaRow[];
  today: string;
  ownerName: (id: string | null) => string | null;
  businessName: (id: string | null) => string | null;
  onStatus: (form: FormData) => Promise<void>;
  back: string;
  canManage: boolean;
}) {
  if (items.length === 0) return <EmptyState title="Nothing on the agenda">Agreed actions land here with an owner and a deadline.</EmptyState>;
  return (
    <ul className="divide-y divide-line">
      {items.map((item) => {
        const overdue = isOverdue(item, today);
        const gaps = agendaGaps(item);
        const owner = ownerName(item.owner_membership_id) ?? item.owner_label;
        return (
          <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm font-medium", item.status === "done" && "text-muted line-through")}>{item.title}</p>
              <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                {businessName(item.business_id) ? <span>{businessName(item.business_id)}</span> : <span>Personal</span>}
                <span>Owner: {owner ?? "none"}</span>
                <span className={cn(overdue && "font-medium text-danger")}>{item.due_date ? `Due ${formatDate(item.due_date)}` : "No deadline"}</span>
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                {overdue ? <Badge tone="bad">Overdue</Badge> : null}
                {item.priority === "high" || item.priority === "critical" ? <Badge tone="warn">{labelFor(item.priority)}</Badge> : null}
                {gaps.map((g) => <Badge key={g} tone="gold">Needs {g}</Badge>)}
              </div>
            </div>
            {canManage ? (
              <form action={onStatus} className="flex items-center gap-1">
                <input type="hidden" name="id" value={item.id} />
                <input type="hidden" name="back" value={back} />
                <label className="sr-only" htmlFor={`status-${item.id}`}>Status</label>
                <select id={`status-${item.id}`} name="status" defaultValue={item.status} className="h-10 sm:h-8 rounded-md border border-line bg-white px-2 text-xs">
                  {ACTION_STATUSES.map((s) => <option key={s} value={s}>{labelFor(s)}</option>)}
                </select>
                <button type="submit" className="h-10 sm:h-8 rounded-md border border-line px-2 text-xs hover:bg-navy-50">Save</button>
              </form>
            ) : <Badge>{labelFor(item.status)}</Badge>}
          </li>
        );
      })}
    </ul>
  );
}
