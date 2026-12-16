import Link from "next/link";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { formatDate, formatMoney } from "@/lib/utils";
import { createBusiness } from "./actions";

export const metadata = { title: "Portfolio" };

type Totals = { pipeline: Map<string, number>; openDeals: number; activeProjects: number; atRisk: number; openRisks: number; highRisks: number; openActions: number; overdue: number; repliesOwed: number; latestNet: Map<string, number>; latestPeriod: string | null };

export default async function PortfolioPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const db = office.supabase;
  const visible = office.selectedBusiness ? [office.selectedBusiness] : office.businesses;
  const ids = visible.map((b) => b.id);
  const today = new Date().toISOString().slice(0, 10);

  const [deals, projects, risks, actions, matters, finance] = ids.length === 0 ? [{ data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }] : await Promise.all([
    db.from("deals").select("business_id, stage, value_amount, currency").in("business_id", ids).not("stage", "in", "(won,lost)"),
    db.from("projects").select("business_id, status").in("business_id", ids).in("status", ["active", "at_risk"]),
    db.from("risks").select("business_id, likelihood, impact").in("business_id", ids).neq("status", "closed"),
    db.from("action_items").select("business_id, due_date").in("business_id", ids).in("status", ["open", "in_progress", "blocked"]),
    db.from("matters").select("business_id").in("business_id", ids).in("status", ["new", "awaiting_my_response", "overdue"]).or("triage.is.null,triage.neq.noise"),
    db.from("financials").select("business_id, period, currency, revenue, expenses").in("business_id", ids).order("period", { ascending: false }).limit(500),
  ]);

  const totals = new Map<string, Totals>();
  const t = (id: string) => {
    if (!totals.has(id)) totals.set(id, { pipeline: new Map(), openDeals: 0, activeProjects: 0, atRisk: 0, openRisks: 0, highRisks: 0, openActions: 0, overdue: 0, repliesOwed: 0, latestNet: new Map(), latestPeriod: null });
    return totals.get(id)!;
  };
  for (const d of deals.data ?? []) {
    const x = t(d.business_id);
    x.openDeals += 1;
    x.pipeline.set(d.currency, (x.pipeline.get(d.currency) ?? 0) + Number(d.value_amount ?? 0));
  }
  for (const p of projects.data ?? []) {
    const x = t(p.business_id);
    x.activeProjects += 1;
    if (p.status === "at_risk") x.atRisk += 1;
  }
  for (const r of risks.data ?? []) {
    const x = t(r.business_id);
    x.openRisks += 1;
    if (r.likelihood * r.impact >= 15) x.highRisks += 1;
  }
  for (const a of actions.data ?? []) {
    const x = t(a.business_id!);
    x.openActions += 1;
    if (a.due_date && a.due_date < today) x.overdue += 1;
  }

  for (const m of matters.data ?? []) if (m.business_id) t(m.business_id).repliesOwed += 1;
  for (const f of finance.data ?? []) {
    const x = t(f.business_id);
    if (x.latestPeriod && f.period !== x.latestPeriod) continue;
    x.latestPeriod = f.period;
    x.latestNet.set(f.currency, (x.latestNet.get(f.currency) ?? 0) + Number(f.revenue ?? 0) - Number(f.expenses ?? 0));
  }

  const portfolioPipeline = new Map<string, number>();
  for (const x of totals.values()) for (const [c, v] of x.pipeline) portfolioPipeline.set(c, (portfolioPipeline.get(c) ?? 0) + v);

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Business Portfolio Office</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">{office.selectedBusiness ? office.selectedBusiness.name : "Portfolio"}</h1>
        <p className="mt-1 text-sm text-muted">
          {office.selectedBusiness ? "Filtered to one business. Switch to All businesses for the consolidated view." : `${visible.length} businesses you can see in ${office.org.name}.`}
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Open pipeline</p>
          <p className="mt-1 font-display text-2xl font-semibold text-navy-900">{portfolioPipeline.size === 0 ? "None" : [...portfolioPipeline].map(([c, v]) => formatMoney(v, c)).join(" + ")}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">High risks</p>
          <p className="mt-1 font-display text-2xl font-semibold text-navy-900">{[...totals.values()].reduce((s, x) => s + x.highRisks, 0)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Overdue actions</p>
          <p className="mt-1 font-display text-2xl font-semibold text-navy-900">{[...totals.values()].reduce((s, x) => s + x.overdue, 0)}</p>
        </Card>
      </div>

      {visible.length === 0 ? (
        <EmptyState title="No businesses yet">{office.can("business.create") ? "Add your first business below." : "Ask an owner to give you access to a business."}</EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {visible.map((b) => {
            const x = totals.get(b.id);
            return (
              <Link key={b.id} href={`/businesses/${b.slug}`}>
                <Card className="h-full p-5 transition-colors hover:border-gold-500">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold text-navy-900">{b.name}</h2>
                      {b.sector ? <p className="text-sm text-muted">{b.sector}</p> : null}
                    </div>
                    {x && x.highRisks > 0 ? <Badge tone="bad">{x.highRisks} high risk</Badge> : null}
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <div><dt className="text-muted">Pipeline</dt><dd className="font-medium">{!x || x.pipeline.size === 0 ? "None" : [...x.pipeline].map(([c, v]) => formatMoney(v, c)).join(" + ")}</dd></div>
                    <div><dt className="text-muted">Open deals</dt><dd className="font-medium">{x?.openDeals ?? 0}</dd></div>
                    <div><dt className="text-muted">Active projects</dt><dd className="font-medium">{x?.activeProjects ?? 0}{x?.atRisk ? <span className="text-warning"> ({x.atRisk} at risk)</span> : null}</dd></div>
                    <div><dt className="text-muted">Replies owed</dt><dd className={`font-medium ${x?.repliesOwed ? "text-warning" : ""}`}>{x?.repliesOwed ?? 0}</dd></div>
                    <div>
                      <dt className="text-muted">Net, {x?.latestPeriod ? formatDate(x.latestPeriod).replace(/^\d+ /, "") : "latest month"}</dt>
                      <dd className="font-medium">{!x || x.latestNet.size === 0 ? "Not recorded" : [...x.latestNet].map(([c, v]) => <span key={c} className={v < 0 ? "text-danger" : ""}>{formatMoney(v, c)} </span>)}</dd>
                    </div>
                    <div><dt className="text-muted">Open actions</dt><dd className="font-medium">{x?.openActions ?? 0}{x?.overdue ? <span className="text-danger"> ({x.overdue} overdue)</span> : null}</dd></div>
                  </dl>
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      {office.can("business.create") ? (
        <Card>
          <CardHeader title="Add a business" description="New businesses need no code changes: each gets its own dashboard, records and permissions." />
          <CardBody>
            <form action={createBusiness} className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" htmlFor="name"><Input id="name" name="name" required minLength={2} maxLength={120} /></Field>
              <Field label="Sector" htmlFor="sector"><Input id="sector" name="sector" maxLength={120} /></Field>
              <div className="sm:col-span-2"><Field label="Description" htmlFor="description"><Textarea id="description" name="description" maxLength={2000} /></Field></div>
              <div className="sm:col-span-2"><Field label="Focus areas" htmlFor="focus" hint="One per line."><Textarea id="focus" name="focus" maxLength={2000} /></Field></div>
              <div className="sm:col-span-2"><Button type="submit">Create business</Button></div>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
