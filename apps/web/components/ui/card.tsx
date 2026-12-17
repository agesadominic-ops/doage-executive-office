import type { HTMLAttributes, ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-[var(--radius-card)] border border-line/80 bg-white shadow-[0_1px_2px_rgba(14,26,43,0.04),0_6px_20px_-12px_rgba(14,26,43,0.12)]", className)} {...props} />;
}

export function CardHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3.5 sm:px-5 sm:py-4">
      <div className="min-w-0">
        <h2 className="text-xl font-semibold text-ink sm:text-lg">{title}</h2>
        {description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-4 py-4 sm:px-5", className)} {...props} />;
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "good" | "warn" | "bad" | "gold"; children: ReactNode }) {
  const tones = {
    neutral: "bg-navy-50 text-navy-900",
    good: "bg-green-50 text-success",
    warn: "bg-amber-50 text-warning",
    bad: "bg-red-50 text-danger",
    gold: "bg-gold-100 text-gold-600",
  } as const;
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", tones[tone])}>{children}</span>;
}

export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-ivory-50/60 px-6 py-8 text-center">
      <div className="mx-auto mb-2 grid size-10 place-items-center rounded-full bg-gold-100 text-gold-600 animate-pop">{icon ?? <Sparkles size={18} />}</div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {children ? <div className="mt-1 text-sm text-muted">{children}</div> : null}
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "success"; children: ReactNode }) {
  const tones = { info: "border-navy-100 bg-navy-50 text-navy-900", error: "border-red-200 bg-red-50 text-danger", success: "border-green-200 bg-green-50 text-success" };
  return <div role={tone === "error" ? "alert" : "status"} className={cn("rounded-lg border px-4 py-3 text-sm", tones[tone])}>{children}</div>;
}
