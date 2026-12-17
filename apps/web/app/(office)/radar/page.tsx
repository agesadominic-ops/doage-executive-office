import Link from "next/link";
import { Radar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, EmptyState, Notice } from "@/components/ui/card";
import { requireFeature, requireOffice } from "@/lib/context";
import { CATEGORIES, IMPORTANCE, SIGNAL_STATUSES, SOURCE_NAMES, sortSignals, sourceLink, type Category, type Importance, type SignalStatus, type SourceType } from "@/lib/radar";
import { formatDate } from "@/lib/utils";
import { refreshRadar, setSignalStatus, signalToTask } from "./actions";

export const metadata = { title: "Opportunity Radar" };

type Row = {
  id: string; kind: "opportunity" | "warning"; category: Category; title: string; detail: string; impact: string;
  recommended_action: string; importance: Importance; source_type: SourceType; source_id: string | null; business_id: string | null;
  relevant_date: string | null; detected_by: "rules" | "ai"; status: SignalStatus; action_item_id: string | null;
  first_seen_at: string; last_seen_at: string; status_changed_at: string | null;
};

const TABS = [
  ["warnings", "Early warnings"],
  ["opportunities", "Opportunities"],
  ["handled", "Handled"],
] as const;

export default async function RadarPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  requireFeature(office, "radar");
  const tab = TABS.find((t) => t[0] === query.tab) ?? TABS[0];
  const back = tab[0] === "warnings" ? "/radar" : `/radar?tab=${tab[0]}`;

  let q = office.supabase
    .from("radar_signals")
    .select("id, kind, category, title, detail, impact, recommended_action, importance, source_type, source_id, business_id, relevant_date, detected_by, status, action_item_id, first_seen_at, last_seen_at, status_changed_at")
    .eq("org_id", office.org.id)
    .limit(200);
  if (tab[0] === "handled") q = q.in("status", ["actioned", "dismissed", "cleared"]).order("status_changed_at", { ascending: false, nullsFirst: false });
  else q = q.in("status", ["open", "acknowledged"]).eq("kind", tab[0] === "warnings" ? "warning" : "opportunity");
  if (office.selectedBusiness) q = q.eq("business_id", office.selectedBusiness.id);
  const { data } = await q.returns<Row[]>();
  const rows = tab[0] === "handled" ? (data ?? []) : sortSignals(data ?? []);

  let counts = office.supabase.from("radar_signals").select("kind, importance").eq("org_id", office.org.id).in("status", ["open", "acknowledged"]);
  if (office.selectedBusiness) counts = counts.eq("business_id", office.selectedBusiness.id);
  const { data: all } = await counts.returns<Array<{ kind: string; importance: Importance }>>();
  const urgent = (all ?? []).filter((r) => r.kind === "warning" && (r.importance === "critical" || r.importance === "high")).length;
  const warnings = (all ?? []).filter((r) => r.kind === "warning").length;
  const opportunities = (all ?? []).filter((r) => r.kind === "opportunity").length;

  const business = (id: string | null) => office.businesses.find((b) => b.id === id) ?? null;
  const canTask = office.can("agenda.manage");

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Business intelligence</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Opportunity Radar</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Early warnings and opportunities found in your own records, checked every hour, plus what the Executive Assistant
            spots in your mail and documents. Each one says where it came from, why it matters and what to do next.
          </p>
        </div>
        <form action={refreshRadar}>
          <input type="hidden" name="back" value={back} />
          <Button variant="outline" size="sm">Scan now</Button>
        </form>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        {[
          { label: "Urgent warnings", value: urgent, tone: urgent ? "text-danger" : "text-navy-900", href: "/radar" },
          { label: "All warnings", value: warnings, tone: "text-navy-900", href: "/radar" },
          { label: "Opportunities", value: opportunities, tone: opportunities ? "text-success" : "text-navy-900", href: "/radar?tab=opportunities" },
        ].map((s) => (
          <Link key={s.label} href={s.href} className="rounded-[var(--radius-card)] border border-line bg-white px-4 py-3 hover:border-gold-500">
            <p className={`font-display text-3xl font-semibold ${s.tone}`}>{s.value}</p>
            <p className="text-xs text-muted">{s.label}</p>
          </Link>
        ))}
      </div>

      <nav className="flex gap-1 overflow-x-auto border-b border-line" aria-label="Radar lists">
        {TABS.map(([key, label]) => (
          <Link key={key} href={key === "warnings" ? "/radar" : `/radar?tab=${key}`} aria-current={tab[0] === key ? "page" : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${tab[0] === key ? "border-gold-500 font-medium text-navy-900" : "border-transparent text-muted hover:text-ink"}`}>
            {label}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <Card>
          <CardBody>
            <EmptyState title={tab[0] === "warnings" ? "No early warnings" : tab[0] === "opportunities" ? "No opportunities flagged" : "Nothing handled yet"}>
              {tab[0] === "warnings" ? "Nothing in your records needs attention right now. The radar checks again every hour."
                : tab[0] === "opportunities" ? "Deals close to closing appear here, along with openings the Executive Assistant finds in your mail and documents."
                : null}
            </EmptyState>
          </CardBody>
        </Card>
      ) : (
        <ul className="space-y-3">
          {rows.map((s) => {
            const b = business(s.business_id);
            const link = sourceLink(s.source_type, s.source_id, b?.slug ?? null);
            const imp = IMPORTANCE[s.importance];
            const open = s.status === "open" || s.status === "acknowledged";
            return (
              <li key={s.id}>
                <Card>
                  <CardBody className="space-y-3 py-4">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge tone={imp.tone}>{imp.label}</Badge>
                      <Badge tone={s.kind === "opportunity" ? "good" : "neutral"}>{CATEGORIES[s.category]}</Badge>
                      {b ? <span className="text-muted">{b.name}</span> : null}
                      {s.status !== "open" ? <span className="text-muted">· {SIGNAL_STATUSES[s.status]}</span> : null}
                    </div>
                    <h2 className="text-base font-semibold text-ink">{s.title}</h2>
                    <dl className="grid gap-2 text-sm sm:grid-cols-[9rem_1fr] sm:gap-x-4">
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted sm:pt-0.5">Source</dt>
                      <dd className="text-ink">
                        {s.detail}
                        <span className="mt-0.5 block text-xs text-muted">
                          {SOURCE_NAMES[s.source_type]} · {s.detected_by === "ai" ? "found by your assistant" : "found by the hourly check"} · first seen {formatDate(s.first_seen_at, office.profile.timezone)}
                          {link ? <> · <Link href={link.href} className="text-navy-700 underline">{link.label}</Link></> : null}
                        </span>
                      </dd>
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted sm:pt-0.5">Why it matters</dt>
                      <dd className="text-ink">{s.impact}</dd>
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted sm:pt-0.5">Recommended</dt>
                      <dd className="text-ink">{s.recommended_action}</dd>
                    </dl>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {open && canTask ? (
                        <form action={signalToTask}>
                          <input type="hidden" name="id" value={s.id} /><input type="hidden" name="back" value={back} />
                          <Button size="sm">Add to agenda</Button>
                        </form>
                      ) : null}
                      {s.status === "open" ? (
                        <form action={setSignalStatus}>
                          <input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="acknowledged" /><input type="hidden" name="back" value={back} />
                          <Button size="sm" variant="outline">Mark as seen</Button>
                        </form>
                      ) : null}
                      {open ? (
                        <>
                          <form action={setSignalStatus}>
                            <input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="actioned" /><input type="hidden" name="back" value={back} />
                            <Button size="sm" variant="outline">Done</Button>
                          </form>
                          <form action={setSignalStatus}>
                            <input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="dismissed" /><input type="hidden" name="back" value={back} />
                            <Button size="sm" variant="ghost">Dismiss</Button>
                          </form>
                        </>
                      ) : s.status !== "cleared" ? (
                        <form action={setSignalStatus}>
                          <input type="hidden" name="id" value={s.id} /><input type="hidden" name="status" value="open" /><input type="hidden" name="back" value={back} />
                          <Button size="sm" variant="ghost">Reopen</Button>
                        </form>
                      ) : null}
                      {s.action_item_id ? <Link href="/agenda" className="self-center text-xs text-navy-700 underline">On the agenda</Link> : null}
                    </div>
                  </CardBody>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <p className="flex items-center gap-2 text-xs text-muted"><Radar size={14} aria-hidden /> Dismissed findings stay dismissed. Findings whose cause goes away move to Handled by themselves.</p>
    </div>
  );
}
