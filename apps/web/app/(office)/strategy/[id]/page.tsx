import Link from "next/link";
import { Lock, Unlock } from "lucide-react";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, EmptyState, Notice } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/field";
import { MonthStrip, ProgressBar, StatusBadge, statusFromRatio } from "@/components/office/strategy";
import { requireOffice } from "@/lib/context";
import type { Person } from "@/lib/people";
import { canEditObjective, formatFigure, LEVELS, objectiveProgress, pct, planProgress, quarterOf, type Kpi, type Level, type Month, type Objective } from "@/lib/strategy";
import { loadPlan, position, results, type KpiResult, type View } from "@/lib/strategy-data";
import { addEntry, addKpi, addObjective, deleteObjective, setPlanLock } from "../actions";

export const metadata = { title: "Strategy" };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const VIEWS: { key: View; label: string }[] = [
  { key: "month", label: "This month" },
  { key: "quarter", label: "This quarter" },
  { key: "year", label: "Year to date" },
];

type Ctx = {
  planId: string;
  back: string;
  objectives: Objective[];
  kpis: Kpi[];
  months: Map<string, Month[]>;
  res: Map<string, KpiResult>;
  ratios: Map<string, number | null>;
  names: Map<string, string>;
  people: Person[];
  me: string;
  manager: boolean;
  open: boolean;
  today: string;
  current: number;
};

function nextLevel(level: Level): Level {
  const i = LEVELS.findIndex((l) => l.key === level);
  return LEVELS[Math.min(i + 1, LEVELS.length - 1)]!.key;
}

function PeopleSelect({ id, people, defaultValue }: { id: string; people: Person[]; defaultValue?: string }) {
  return (
    <Select id={id} name="owner_membership_id" defaultValue={defaultValue ?? ""} aria-label="Owner">
      <option value="">No owner yet</option>
      {people.map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}</option>)}
    </Select>
  );
}

function GoalForm({ ctx, parent, level }: { ctx: Ctx; parent: string | null; level: Level }) {
  return (
    <form action={addObjective} className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
      <input type="hidden" name="plan_id" value={ctx.planId} />
      <input type="hidden" name="back" value={ctx.back} />
      {parent ? <input type="hidden" name="parent_id" value={parent} /> : null}
      <Input name="title" placeholder="What must be achieved?" aria-label="Goal" required />
      <Select name="level" defaultValue={level} aria-label="Level">
        {LEVELS.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
      </Select>
      <PeopleSelect id={`owner-${parent ?? "top"}`} people={ctx.people} />
      <Button type="submit" size="sm">Add goal</Button>
    </form>
  );
}

function KpiForm({ ctx, objective }: { ctx: Ctx; objective: Objective }) {
  return (
    <form action={addKpi} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <input type="hidden" name="plan_id" value={ctx.planId} />
      <input type="hidden" name="objective_id" value={objective.id} />
      <input type="hidden" name="back" value={ctx.back} />
      <Input name="name" placeholder="KPI, e.g. Revenue or New clients" aria-label="KPI name" required className="lg:col-span-2" />
      <Input name="annual_target" inputMode="decimal" placeholder="Target for the year" aria-label="Target for the year" required />
      <Select name="unit" defaultValue="number" aria-label="Measured in">
        <option value="number">A count</option>
        <option value="currency">Money (KES)</option>
        <option value="percent">A percentage</option>
      </Select>
      <Select name="aggregation" defaultValue="sum" aria-label="How figures add up">
        <option value="sum">Figures add up over the year</option>
        <option value="average">Average of the figures</option>
        <option value="last">Latest figure is the level</option>
      </Select>
      <Select name="direction" defaultValue="up" aria-label="Better when">
        <option value="up">Higher is better</option>
        <option value="down">Lower is better</option>
      </Select>
      <Select name="frequency" defaultValue="monthly" aria-label="Entered">
        <option value="daily">Entered daily</option>
        <option value="weekly">Entered weekly</option>
        <option value="monthly">Entered monthly</option>
      </Select>
      <Input name="baseline" inputMode="decimal" placeholder="Starting level (optional)" aria-label="Starting level" />
      <PeopleSelect id={`kpi-owner-${objective.id}`} people={ctx.people} defaultValue={objective.owner_membership_id ?? undefined} />
      <div><Button type="submit" size="sm">Add KPI</Button></div>
    </form>
  );
}

function KpiRow({ ctx, kpi, editable }: { ctx: Ctx; kpi: Kpi; editable: boolean }) {
  const r = ctx.res.get(kpi.id)!;
  const canEnter = editable || kpi.owner_membership_id === ctx.me;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <Link href={`/strategy/kpi/${kpi.id}`} className="font-medium text-navy-800 hover:underline">{kpi.name}</Link>
          <p className="text-xs text-muted">
            {formatFigure(r.actual, kpi.unit, kpi.currency)} of {formatFigure(r.target, kpi.unit, kpi.currency)}
            {kpi.owner_membership_id ? ` · ${ctx.names.get(kpi.owner_membership_id) ?? "Someone"}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <MonthStrip months={ctx.months.get(kpi.id) ?? []} direction={kpi.direction} current={ctx.current} />
          <span className="w-12 text-right text-sm font-semibold tabular-nums text-navy-900">{pct(r.ratio)}</span>
          <StatusBadge status={r.status} />
        </div>
      </div>
      {canEnter ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-medium text-navy-700">Add a figure</summary>
          <form action={addEntry} className="mt-2 grid gap-2 sm:grid-cols-[auto_1fr_2fr_auto]">
            <input type="hidden" name="kpi_id" value={kpi.id} />
            <input type="hidden" name="back" value={ctx.back} />
            <Input type="date" name="entry_date" defaultValue={ctx.today} aria-label="Date" required />
            <Input name="value" inputMode="decimal" placeholder={kpi.aggregation === "sum" ? "Amount for this day or period" : "Figure"} aria-label="Figure" required />
            <Input name="note" placeholder="Note (optional)" aria-label="Note" />
            <Button type="submit" size="sm">Save</Button>
          </form>
        </details>
      ) : null}
    </li>
  );
}

function GoalNode({ ctx, goal, depth }: { ctx: Ctx; goal: Objective; depth: number }) {
  const ratio = objectiveProgress(goal.id, ctx.objectives, ctx.kpis, ctx.ratios);
  const status = statusFromRatio(ratio);
  const editable = ctx.open && canEditObjective(goal.id, ctx.objectives, ctx.me, ctx.manager);
  const kpis = ctx.kpis.filter((k) => k.objective_id === goal.id);
  const children = ctx.objectives.filter((o) => o.parent_id === goal.id);
  const level = LEVELS.find((l) => l.key === goal.level);
  return (
    <div className={depth ? "border-l-2 border-navy-100 pl-4" : ""}>
      <div className="py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={goal.level === "board" ? "gold" : "neutral"}>{level?.short ?? goal.level}</Badge>
          <h3 className="font-semibold text-ink">{goal.title}</h3>
          {goal.owner_membership_id ? <span className="text-xs text-muted">{ctx.names.get(goal.owner_membership_id) ?? "Someone"}</span> : null}
        </div>
        <div className="mt-2 flex items-center gap-3">
          <ProgressBar ratio={ratio} status={status} className="max-w-sm" />
          <span className="text-sm font-semibold tabular-nums text-navy-900">{pct(ratio)}</span>
        </div>
      </div>
      {kpis.length ? <ul className="divide-y divide-line/60">{kpis.map((k) => <KpiRow key={k.id} ctx={ctx} kpi={k} editable={editable} />)}</ul> : null}
      {editable ? (
        <details className="mb-2 mt-1">
          <summary className="cursor-pointer text-xs font-medium text-navy-700">Add a KPI or a goal under this</summary>
          <div className="mt-3 space-y-4 rounded-lg bg-navy-50/50 p-3">
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted">New KPI for this goal</p>
              <KpiForm ctx={ctx} objective={goal} />
            </div>
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted">Cascade: a goal that supports this one</p>
              <GoalForm ctx={ctx} parent={goal.id} level={nextLevel(goal.level)} />
            </div>
            <form action={deleteObjective}>
              <input type="hidden" name="id" value={goal.id} />
              <input type="hidden" name="back" value={ctx.back} />
              <Button type="submit" size="sm" variant="ghost" className="text-danger">Remove this goal and everything under it</Button>
            </form>
          </div>
        </details>
      ) : null}
      {children.length ? <div className="mt-1 space-y-2">{children.map((c) => <GoalNode key={c.id} ctx={ctx} goal={c} depth={depth + 1} />)}</div> : null}
    </div>
  );
}

export default async function PlanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const office = await requireOffice();
  const data = await loadPlan(office, id);
  if (!data) notFound();
  const { plan, objectives, kpis, months, people, names, manager, open } = data;
  const view: View = query.view === "month" || query.view === "quarter" ? query.view : "year";
  const at = position(plan.year, office.profile.timezone);
  const res = results(kpis, months, view, at);
  const ratios = new Map([...res].map(([k, v]) => [k, v.ratio]));
  const overall = planProgress(objectives, kpis, ratios);
  const counts = { on_track: 0, at_risk: 0, off_track: 0, no_data: 0 };
  for (const r of res.values()) counts[r.status]++;
  const back = `/strategy/${plan.id}${view === "year" ? "" : `?view=${view}`}`;
  const ctx: Ctx = { planId: plan.id, back, objectives, kpis, months, res, ratios, names, people, me: office.membership.id, manager, open, today: at.today, current: at.month };
  const roots = objectives.filter((o) => o.parent_id === null);
  const period = view === "month" ? MONTHS[at.month - 1] : view === "quarter" ? `Quarter ${quarterOf(at.month)}` : `January to ${MONTHS[at.month - 1]}`;
  const bizName = plan.business_id ? office.businesses.find((b) => b.id === plan.business_id)?.name : null;
  const behind = kpis.filter((k) => res.get(k.id)?.status === "off_track" || res.get(k.id)?.status === "at_risk");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Strategy {plan.year}{bizName ? ` · ${bizName}` : ""}</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">{plan.title}</h1>
          {plan.theme ? <p className="mt-1 max-w-2xl text-sm text-muted">{plan.theme}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {plan.locked_at ? <Badge tone="gold"><Lock size={12} className="mr-1" /> Targets locked</Badge> : null}
          {office.can("org.owner") ? (
            <form action={setPlanLock}>
              <input type="hidden" name="plan_id" value={plan.id} />
              <input type="hidden" name="lock" value={plan.locked_at ? "0" : "1"} />
              <Button type="submit" size="sm" variant={plan.locked_at ? "outline" : "accent"}>{plan.locked_at ? <><Unlock size={14} /> Unlock targets</> : <><Lock size={14} /> Lock agreed targets</>}</Button>
            </form>
          ) : null}
          <Link href={`/strategy/upload?plan=${plan.id}`}><Button size="sm" variant="outline">Upload a strategy</Button></Link>
          <Link href="/strategy?all=1" className="text-sm font-medium text-navy-700 underline">All plans</Link>
        </div>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card className="overflow-hidden">
        <div className="grid gap-6 bg-navy-900 px-5 py-6 text-ivory-50 sm:grid-cols-[auto_1fr] sm:items-center sm:px-7">
          <div>
            <p className="text-xs uppercase tracking-[0.14em] text-gold-400">Achieved · {period}</p>
            <p className="mt-1 font-display text-6xl font-semibold tabular-nums">{pct(overall)}</p>
          </div>
          <div className="space-y-3">
            <ProgressBar ratio={overall} status={statusFromRatio(overall)} className="h-3 bg-white/10" />
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <span><span className="font-semibold text-green-300">{counts.on_track}</span> on track</span>
              <span><span className="font-semibold text-amber-300">{counts.at_risk}</span> slipping</span>
              <span><span className="font-semibold text-red-300">{counts.off_track}</span> behind</span>
              <span className="text-ivory-50/70">{counts.no_data} waiting for figures</span>
            </div>
          </div>
        </div>
        <nav className="flex gap-1 border-t border-line bg-white px-3 py-2 text-sm" aria-label="Period">
          {VIEWS.map((v) => (
            <Link key={v.key} href={`/strategy/${plan.id}${v.key === "year" ? "" : `?view=${v.key}`}`} aria-current={view === v.key ? "page" : undefined}
              className={`rounded-full px-3 py-1 ${view === v.key ? "bg-navy-900 text-ivory-50" : "text-navy-800 hover:bg-navy-50"}`}>{v.label}</Link>
          ))}
        </nav>
      </Card>

      {plan.locked_at && !open ? (
        <Notice tone="info">The targets for this plan have been agreed and locked. You can still add figures; ask the owner if a target needs to change.</Notice>
      ) : null}

      {behind.length ? (
        <Notice tone="error">
          <span className="font-medium">Needs attention: </span>
          {behind.map((k, i) => (
            <span key={k.id}>{i ? ", " : ""}<Link href={`/strategy/kpi/${k.id}`} className="underline">{k.name}</Link> ({pct(res.get(k.id)!.ratio)})</span>
          ))}
        </Notice>
      ) : null}

      <Card>
        <CardBody className="space-y-4">
          {roots.length ? roots.map((g) => <GoalNode key={g.id} ctx={ctx} goal={g} depth={0} />) : (
            <EmptyState title="No goals yet">{manager ? <>Upload the group strategy and the goals are drafted for you, or add the board&apos;s goals below. <Link href={`/strategy/upload?plan=${plan.id}`} className="underline">Upload a strategy</Link></> : "Goals will appear here once they are set."}</EmptyState>
          )}
          {manager ? (
            <div className="border-t border-line pt-4">
              <p className="mb-1.5 text-sm font-medium text-ink">Add a top-level goal</p>
              <GoalForm ctx={ctx} parent={null} level="board" />
            </div>
          ) : null}
        </CardBody>
      </Card>

      <p className="text-xs text-muted">
        Figures roll up by themselves: daily and weekly entries add up to the month, months to the quarter and the year. A KPI is on track at 95% of its target so far, slipping from 80%, and behind below that. Owners get an alert when a KPI changes status, and a reminder on the 1st to add last month&apos;s figure.
      </p>
    </div>
  );
}
