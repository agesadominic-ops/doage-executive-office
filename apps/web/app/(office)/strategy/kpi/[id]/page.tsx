import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { ProgressBar, StatusBadge } from "@/components/office/strategy";
import { requireOffice } from "@/lib/context";
import { canEditObjective, formatFigure, pct, QUARTERS, rollUp, type Kpi } from "@/lib/strategy";
import { loadPlan, monthsFor, position } from "@/lib/strategy-data";
import { formatDate } from "@/lib/utils";
import { addEntry, deleteEntry, deleteKpi, setMonthlyTargets } from "../../actions";

export const metadata = { title: "KPI" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type Entry = { id: string; entry_date: string; value: number; note: string | null; entered_by: string | null };

export default async function KpiPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const office = await requireOffice();
  const { data: row } = await office.supabase.from("strategy_kpis").select("plan_id").eq("id", id).maybeSingle<{ plan_id: string }>();
  if (!row) notFound();
  const data = await loadPlan(office, row.plan_id);
  const kpi = data?.kpis.find((k) => k.id === id) as Kpi | undefined;
  if (!data || !kpi) notFound();
  const tz = office.profile.timezone;
  const at = position(data.plan.year, tz);
  const months = data.months.get(kpi.id) ?? [];
  const ytd = rollUp(kpi, monthsFor(kpi, months, "year", at));
  const goal = data.objectives.find((o) => o.id === kpi.objective_id);
  const editable = data.open && canEditObjective(kpi.objective_id, data.objectives, office.membership.id, data.manager);
  const canEnter = editable || kpi.owner_membership_id === office.membership.id;
  const { data: setTargets } = await office.supabase.from("strategy_kpi_targets").select("month, target").eq("kpi_id", kpi.id).returns<{ month: number; target: number }[]>();
  const custom = new Map((setTargets ?? []).map((t) => [t.month, Number(t.target)]));
  const { data: entries } = await office.supabase.from("strategy_kpi_entries").select("id, entry_date, value, note, entered_by")
    .eq("kpi_id", kpi.id).order("entry_date", { ascending: false }).order("created_at", { ascending: false }).limit(200).returns<Entry[]>();
  const fmt = (v: number | null) => formatFigure(v, kpi.unit, kpi.currency);
  const back = `/strategy/kpi/${kpi.id}`;

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/strategy/${data.plan.id}`} className="text-sm text-navy-700 underline">{data.plan.year} · {data.plan.title}</Link>
        <h1 className="mt-1 text-3xl sm:text-4xl font-semibold text-navy-900">{kpi.name}</h1>
        <p className="mt-1 text-sm text-muted">
          {goal ? `Supports: ${goal.title}. ` : ""}
          {kpi.owner_membership_id ? `Owner: ${data.names.get(kpi.owner_membership_id) ?? "Someone"}. ` : ""}
          Target for the year {fmt(kpi.annual_target)}{kpi.direction === "down" ? " (lower is better)" : ""}.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardBody className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <p className="text-sm text-muted">Year to date: <span className="font-semibold text-ink">{fmt(ytd.actual)}</span> of {fmt(ytd.target)}</p>
            <span className="flex items-center gap-2"><span className="text-2xl font-semibold tabular-nums text-navy-900">{pct(ytd.ratio)}</span><StatusBadge status={ytd.status} /></span>
          </div>
          <ProgressBar ratio={ytd.ratio} status={ytd.status} className="h-3" />
          {canEnter ? (
            <form action={addEntry} className="grid gap-2 pt-2 sm:grid-cols-[auto_1fr_2fr_auto]">
              <input type="hidden" name="kpi_id" value={kpi.id} />
              <input type="hidden" name="back" value={back} />
              <Input type="date" name="entry_date" defaultValue={at.today} aria-label="Date" required />
              <Input name="value" inputMode="decimal" placeholder="Figure" aria-label="Figure" required />
              <Input name="note" placeholder="Note (optional)" aria-label="Note" />
              <Button type="submit">Add figure</Button>
            </form>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Month by month" description="Quarters roll up the months; the year rolls up the quarters." />
        <CardBody className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr><th className="py-2 font-medium">Period</th><th className="py-2 text-right font-medium">Target</th><th className="py-2 text-right font-medium">Actual</th><th className="py-2 text-right font-medium">Achieved</th><th className="py-2 pl-3 font-medium">Status</th></tr>
            </thead>
            <tbody>
              {QUARTERS.map((q, qi) => {
                const qMonths = months.filter((m) => (q as readonly number[]).includes(m.month));
                const qr = rollUp(kpi, qMonths);
                return [
                  ...qMonths.map((m) => {
                    const r = rollUp(kpi, [m]);
                    const future = m.month > at.month;
                    return (
                      <tr key={m.month} className={`border-t border-line/60 ${future ? "text-muted" : ""}`}>
                        <td className="py-2">{MONTHS[m.month - 1]}</td>
                        <td className="py-2 text-right tabular-nums">{fmt(m.target)}</td>
                        <td className="py-2 text-right tabular-nums">{fmt(m.actual)}</td>
                        <td className="py-2 text-right tabular-nums">{future ? "" : pct(r.ratio)}</td>
                        <td className="py-2 pl-3">{future ? null : <StatusBadge status={r.status} />}</td>
                      </tr>
                    );
                  }),
                  <tr key={`q${qi}`} className="border-t border-line bg-navy-50/60 font-semibold">
                    <td className="py-2">Quarter {qi + 1}</td>
                    <td className="py-2 text-right tabular-nums">{fmt(qr.target)}</td>
                    <td className="py-2 text-right tabular-nums">{fmt(qr.actual)}</td>
                    <td className="py-2 text-right tabular-nums">{pct(qr.ratio)}</td>
                    <td className="py-2 pl-3"><StatusBadge status={qr.status} /></td>
                  </tr>,
                ];
              })}
            </tbody>
          </table>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Figures entered" />
        <CardBody>
          {entries?.length ? (
            <ul className="divide-y divide-line/60">
              {entries.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span><span className="font-medium tabular-nums text-ink">{fmt(Number(e.value))}</span> <span className="text-muted">· {formatDate(e.entry_date, tz)}{e.note ? ` · ${e.note}` : ""}</span></span>
                  {canEnter ? (
                    <form action={deleteEntry}>
                      <input type="hidden" name="id" value={e.id} />
                      <input type="hidden" name="back" value={back} />
                      <Button type="submit" size="sm" variant="ghost">Remove</Button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No figures yet" />}
        </CardBody>
      </Card>

      {editable ? (
        <Card>
          <CardHeader title="Monthly targets" description="Leave a month empty to use the even spread of the year's target. Useful for seasonal businesses." />
          <CardBody>
            <form action={setMonthlyTargets} className="space-y-4">
              <input type="hidden" name="kpi_id" value={kpi.id} />
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                {MONTHS.map((m, i) => (
                  <Field key={m} label={m} htmlFor={`m${i + 1}`}>
                    <Input id={`m${i + 1}`} name={`m${i + 1}`} inputMode="decimal" defaultValue={custom.get(i + 1)?.toString() ?? ""} placeholder={months[i]?.target === null || months[i]?.target === undefined ? "" : String(Math.round(months[i]!.target! * 100) / 100)} />
                  </Field>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit">Save targets</Button>
              </div>
            </form>
            <form action={deleteKpi} className="mt-6 border-t border-line pt-4">
              <input type="hidden" name="id" value={kpi.id} />
              <input type="hidden" name="plan_id" value={data.plan.id} />
              <Button type="submit" size="sm" variant="ghost" className="text-danger">Remove this KPI and its figures</Button>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
