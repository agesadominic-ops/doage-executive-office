import { Badge } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { pct, STATUS_LABEL, type Month, type Status } from "@/lib/strategy";

export const STATUS_TONE: Record<Status, "neutral" | "good" | "warn" | "bad"> = { no_data: "neutral", on_track: "good", at_risk: "warn", off_track: "bad" };
const BAR: Record<Status, string> = { no_data: "bg-navy-100", on_track: "bg-success", at_risk: "bg-warning", off_track: "bg-danger" };

export function StatusBadge({ status }: { status: Status }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

export function statusFromRatio(ratio: number | null): Status {
  if (ratio === null) return "no_data";
  return ratio >= 0.95 ? "on_track" : ratio >= 0.8 ? "at_risk" : "off_track";
}

/** A slim bar, filled to the share achieved (capped at 100%). */
export function ProgressBar({ ratio, status, className }: { ratio: number | null; status: Status; className?: string }) {
  const width = ratio === null ? 0 : Math.max(2, Math.min(100, Math.round(ratio * 100)));
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-navy-50", className)} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={ratio === null ? undefined : Math.round(ratio * 100)} aria-label={`Achieved ${pct(ratio)}`}>
      <div className={cn("h-full rounded-full", BAR[status])} style={{ width: `${width}%` }} />
    </div>
  );
}

const MONTH_INITIALS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

/** Twelve small columns, one per month: the share of that month's target achieved. */
export function MonthStrip({ months, direction, current }: { months: Month[]; direction: "up" | "down"; current: number }) {
  return (
    <div className="flex items-end gap-0.5" aria-hidden>
      {Array.from({ length: 12 }, (_, i) => {
        const m = months.find((x) => x.month === i + 1);
        let ratio: number | null = null;
        if (m && m.actual !== null && m.target !== null) {
          ratio = direction === "up" ? (m.target === 0 ? 1 : m.actual / m.target) : m.actual <= 0 ? 1 : m.target / m.actual;
        }
        const status = m && m.entries > 0 ? statusFromRatio(ratio) : "no_data";
        const h = ratio === null ? 3 : Math.max(3, Math.min(22, Math.round(ratio * 22)));
        return (
          <div key={i} className="flex flex-col items-center gap-0.5">
            <div className={cn("w-2.5 rounded-sm", i + 1 > current ? "bg-navy-50" : BAR[status])} style={{ height: `${h}px` }} />
            <span className={cn("text-[9px] leading-none", i + 1 === current ? "font-semibold text-navy-900" : "text-muted")}>{MONTH_INITIALS[i]}</span>
          </div>
        );
      })}
    </div>
  );
}
