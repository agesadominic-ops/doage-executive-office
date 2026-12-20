import Link from "next/link";
import { redirect } from "next/navigation";
import { todayIn } from "@doage/core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { createPlan } from "./actions";

export const metadata = { title: "Strategy" };

type PlanRow = { id: string; year: number; title: string; status: string; business_id: string | null };

export default async function StrategyPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const year = Number(todayIn(office.profile.timezone).slice(0, 4));
  const { data } = await office.supabase.from("strategy_plans").select("id, year, title, status, business_id").eq("org_id", office.org.id)
    .order("year", { ascending: false }).order("created_at").returns<PlanRow[]>();
  const plans = data ?? [];
  const current = plans.filter((p) => p.year === year && p.status === "active");
  if (current.length === 1 && !query.all && !query.error && !query.notice) redirect(`/strategy/${current[0]!.id}`);
  const manager = office.can("decisions.approve") || office.can("org.admin");
  const bizName = new Map(office.businesses.map((b) => [b.id, b.name]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Strategy</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Annual strategy</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Set the year&apos;s goals at board level, cascade them to the CEO, the executive committee and each person, and track the KPIs behind them month by month.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/strategy/upload"><Button size="sm">Upload a strategy</Button></Link>
          <a href="/export/targets" download className="text-sm font-medium text-navy-700 underline">Download Excel</a>
        </div>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title="Plans" />
        <CardBody>
          {plans.length ? (
            <ul className="divide-y divide-line/60">
              {plans.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <Link href={`/strategy/${p.id}`} className="font-medium text-navy-800 hover:underline">{p.year} · {p.title}</Link>
                  <span className="flex items-center gap-2 text-xs text-muted">
                    {p.business_id ? bizName.get(p.business_id) ?? "Business" : "Whole group"}
                    <Badge tone={p.status === "active" ? "good" : "neutral"}>{p.status === "active" ? "Active" : p.status === "draft" ? "Draft" : "Closed"}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No strategy plan yet">{manager ? "Create this year's plan below." : "Your executive team hasn't set one up yet."}</EmptyState>
          )}
        </CardBody>
      </Card>

      {manager ? (
        <Card id="new">
          <CardHeader title="New plan" description="One plan per year. Add a separate plan for a business if it has its own targets." />
          <CardBody>
            <form action={createPlan} className="grid gap-4 sm:grid-cols-2">
              <Field label="Year" htmlFor="year"><Input id="year" name="year" type="number" min={2000} max={2100} defaultValue={plans.some((p) => p.year === year) ? year + 1 : year} required /></Field>
              <Field label="For" htmlFor="business_id">
                <Select id="business_id" name="business_id" defaultValue="">
                  <option value="">Whole group</option>
                  {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
              <div className="sm:col-span-2"><Field label="Name" htmlFor="title"><Input id="title" name="title" placeholder={`Strategy ${year}`} required /></Field></div>
              <div className="sm:col-span-2"><Field label="Theme for the year (optional)" htmlFor="theme"><Textarea id="theme" name="theme" rows={2} placeholder="e.g. Grow recurring revenue and build the team" /></Field></div>
              <div><Button type="submit">Create plan</Button></div>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
