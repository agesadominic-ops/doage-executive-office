import Link from "next/link";
import { todayIn } from "@doage/core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { labelFor, PROJECT_STATUSES } from "@/lib/portfolio";
import { isOverdue, STATUS_LABEL, STATUS_TONE, type IssueStatus } from "@/lib/issues";
import { formatDate } from "@/lib/utils";
import { createProject } from "./actions";

export const metadata = { title: "Projects" };

type Project = { id: string; name: string; status: string; owner_name: string | null; due_date: string | null; business_id: string };
type IssueRow = { id: string; project_id: string; title: string; status: IssueStatus; due_date: string | null; assignee_membership_id: string | null };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const today = todayIn(tz);
  const businessFilter = office.businesses.find((b) => b.slug === query.business) ?? null;

  let projectsQuery = office.supabase.from("projects").select("id, name, status, owner_name, due_date, business_id").eq("org_id", office.org.id)
    .order("due_date", { ascending: true, nullsFirst: false }).limit(300);
  if (businessFilter) projectsQuery = projectsQuery.eq("business_id", businessFilter.id);
  const [{ data: projects }, { data: issues }] = await Promise.all([
    projectsQuery.returns<Project[]>(),
    office.supabase.from("project_issues").select("id, project_id, title, status, due_date, assignee_membership_id").eq("org_id", office.org.id)
      .in("status", ["open", "in_progress", "blocked"]).limit(2000).returns<IssueRow[]>(),
  ]);
  const open = issues ?? [];
  const mine = open.filter((i) => i.assignee_membership_id === office.membership.id);
  const names = new Map((projects ?? []).map((p) => [p.id, p.name]));
  const bizName = new Map(office.businesses.map((b) => [b.id, b.name]));
  const active = (projects ?? []).filter((p) => p.status !== "completed" && p.status !== "cancelled");
  const finished = (projects ?? []).filter((p) => !active.includes(p));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Business Portfolio Office</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Projects</h1>
          <p className="mt-1 text-sm text-muted">Every project across your businesses, with its open issues and who is handling them.</p>
        </div>
        <div className="flex gap-4">
          <a href="/export/issues" download className="text-sm font-medium text-navy-700 underline">Download Excel</a>
          <a href="#new" className="text-sm font-medium text-navy-700 underline">New project</a>
        </div>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <nav className="flex flex-wrap gap-2 text-sm" aria-label="Filter by business">
        <Link href="/projects" aria-current={!businessFilter ? "page" : undefined} className={`rounded-full border px-3 py-1 ${!businessFilter ? "border-navy-900 bg-navy-900 text-ivory-50" : "border-line"}`}>All</Link>
        {office.businesses.map((b) => (
          <Link key={b.id} href={`/projects?business=${b.slug}`} aria-current={businessFilter?.id === b.id ? "page" : undefined}
            className={`rounded-full border px-3 py-1 ${businessFilter?.id === b.id ? "border-navy-900 bg-navy-900 text-ivory-50" : "border-line"}`}>{b.name}</Link>
        ))}
      </nav>

      {mine.length ? (
        <Card>
          <CardHeader title="Assigned to you" description="Open issues that are yours to handle." />
          <CardBody>
            <ul className="divide-y divide-line/60">
              {mine.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <Link href={`/projects/${i.project_id}#issue-${i.id}`} className="font-medium text-navy-800 hover:underline">{i.title}</Link>
                  <span className="flex items-center gap-2 text-xs text-muted">
                    {names.get(i.project_id) ?? "Project"}
                    <Badge tone={STATUS_TONE[i.status]}>{STATUS_LABEL[i.status]}</Badge>
                    {i.due_date ? <span className={isOverdue(i.status, i.due_date, today) ? "font-medium text-danger" : ""}>Due {formatDate(i.due_date, tz)}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader title={`Active projects (${active.length})`} />
        <CardBody>
          {active.length === 0 ? <EmptyState title="No active projects">Add one below.</EmptyState> : (
            <ul className="divide-y divide-line/60">
              {active.map((p) => {
                const its = open.filter((i) => i.project_id === p.id);
                const late = its.filter((i) => isOverdue(i.status, i.due_date, today)).length;
                const blocked = its.filter((i) => i.status === "blocked").length;
                return (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <Link href={`/projects/${p.id}`} className="font-medium text-navy-800 hover:underline">{p.name}</Link>
                      <p className="text-xs text-muted">{bizName.get(p.business_id) ?? ""}{p.owner_name ? ` · Lead: ${p.owner_name}` : ""}{p.due_date ? ` · Due ${formatDate(p.due_date, tz)}` : ""}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge tone={p.status === "at_risk" ? "bad" : p.status === "on_hold" ? "warn" : "neutral"}>{labelFor(p.status)}</Badge>
                      <span className="text-muted">{its.length} open {its.length === 1 ? "issue" : "issues"}</span>
                      {blocked ? <Badge tone="bad">{blocked} blocked</Badge> : null}
                      {late ? <Badge tone="warn">{late} overdue</Badge> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      {finished.length ? (
        <details className="rounded-xl border border-line bg-white p-4 text-sm">
          <summary className="cursor-pointer font-medium text-navy-800">Completed and cancelled ({finished.length})</summary>
          <ul className="mt-3 space-y-1">
            {finished.map((p) => <li key={p.id}><Link href={`/projects/${p.id}`} className="hover:underline">{p.name}</Link> <span className="text-muted">· {labelFor(p.status)}</span></li>)}
          </ul>
        </details>
      ) : null}

      {office.businesses.length ? (
        <Card id="new">
          <CardHeader title="New project" />
          <CardBody>
            <form action={createProject} className="grid gap-4 sm:grid-cols-2">
              <Field label="Business" htmlFor="p-biz">
                <Select id="p-biz" name="business_id" defaultValue={businessFilter?.id ?? office.selectedBusiness?.id ?? office.businesses[0]?.id}>
                  {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
              <Field label="Project name" htmlFor="p-name"><Input id="p-name" name="name" required minLength={2} maxLength={200} /></Field>
              <Field label="Status" htmlFor="p-status">
                <Select id="p-status" name="status" defaultValue="active">{PROJECT_STATUSES.map((s) => <option key={s} value={s}>{labelFor(s)}</option>)}</Select>
              </Field>
              <Field label="Project lead" htmlFor="p-owner"><Input id="p-owner" name="owner_name" maxLength={160} /></Field>
              <Field label="Due date" htmlFor="p-due"><Input id="p-due" name="due_date" type="date" /></Field>
              <div className="sm:col-span-2">
                <Field label="Description" htmlFor="p-desc"><Textarea id="p-desc" name="description" rows={3} maxLength={8000} /></Field>
              </div>
              <div><Button type="submit">Create project</Button></div>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
