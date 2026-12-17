import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Trash2 } from "lucide-react";
import { todayIn } from "@doage/core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { listPeople, type Person } from "@/lib/people";
import { labelFor } from "@/lib/portfolio";
import { ISSUE_PRIORITIES, ISSUE_STATUSES, isOpenStatus, isOverdue, PRIORITY_TONE, STATUS_LABEL, STATUS_TONE, type IssuePriority, type IssueStatus } from "@/lib/issues";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { addIssue, deleteIssue, updateIssue } from "../actions";

export const metadata = { title: "Project" };

type Project = { id: string; name: string; status: string; owner_name: string | null; start_date: string | null; due_date: string | null; description: string | null; business_id: string };
type Issue = {
  id: string; title: string; description: string | null; priority: IssuePriority; status: IssueStatus; due_date: string | null;
  assignee_membership_id: string | null; assignee_name: string | null; assignee_email: string | null; assignee_company: string | null;
  resolved_at: string | null; created_by: string; created_at: string;
};
type Update = { id: string; issue_id: string; body: string; author_id: string; created_at: string };

function AssigneeFields({ people, idPrefix, issue }: { people: Person[]; idPrefix: string; issue?: Issue }) {
  const current = issue?.assignee_membership_id ?? (issue?.assignee_name || issue?.assignee_email ? "external" : "");
  return (
    <fieldset className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
      <Field label="Assigned to" htmlFor={`${idPrefix}-who`} hint="A team member, or an outside person such as a supplier, consultant or client.">
        <Select id={`${idPrefix}-who`} name="assignee" defaultValue={current}>
          <option value="">Nobody yet</option>
          {people.map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}{p.title ? ` (${p.title})` : ""}</option>)}
          <option value="external">Someone outside the team…</option>
        </Select>
      </Field>
      <div className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
        <Field label="Outside person's name" htmlFor={`${idPrefix}-name`}><Input id={`${idPrefix}-name`} name="assignee_name" defaultValue={issue?.assignee_name ?? ""} maxLength={160} /></Field>
        <Field label="Their email" htmlFor={`${idPrefix}-email`}><Input id={`${idPrefix}-email`} name="assignee_email" type="email" defaultValue={issue?.assignee_email ?? ""} /></Field>
        <Field label="Company" htmlFor={`${idPrefix}-co`}><Input id={`${idPrefix}-co`} name="assignee_company" defaultValue={issue?.assignee_company ?? ""} maxLength={160} /></Field>
      </div>
      <p className="-mt-1 text-xs text-muted sm:col-span-2">Fill in the outside person&apos;s details only when you choose &quot;Someone outside the team&quot;.</p>
    </fieldset>
  );
}

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const today = todayIn(tz);
  const { data: project } = await office.supabase.from("projects").select("id, name, status, owner_name, start_date, due_date, description, business_id").eq("id", id).maybeSingle<Project>();
  if (!project) notFound();
  const business = office.businesses.find((b) => b.id === project.business_id);
  const [{ data: canEdit }, { data: issueRows }, peopleAll] = await Promise.all([
    office.supabase.rpc("can_edit_business_ui", { p_business: project.business_id }),
    office.supabase.from("project_issues").select("*").eq("project_id", id).order("created_at", { ascending: false }).returns<Issue[]>(),
    listPeople(office),
  ]);
  const issues = issueRows ?? [];
  const { data: updateRows } = issues.length
    ? await office.supabase.from("project_issue_updates").select("id, issue_id, body, author_id, created_at").in("issue_id", issues.map((i) => i.id)).order("created_at").returns<Update[]>()
    : { data: [] as Update[] };
  const people = peopleAll.filter((p) => p.status === "active");
  const byMembership = new Map(peopleAll.map((p) => [p.membershipId, p]));
  const byUser = new Map(peopleAll.map((p) => [p.userId, p.name]));
  const filter = query.show === "all" ? "all" : query.show === "done" ? "done" : "open";
  const shown = issues.filter((i) => filter === "all" || (filter === "open" ? isOpenStatus(i.status) : !isOpenStatus(i.status)));
  const counts = { open: issues.filter((i) => isOpenStatus(i.status)).length, done: issues.filter((i) => !isOpenStatus(i.status)).length };
  const who = (i: Issue) => i.assignee_membership_id
    ? byMembership.get(i.assignee_membership_id)?.name ?? "Team member"
    : i.assignee_name || i.assignee_email
      ? `${i.assignee_name ?? i.assignee_email}${i.assignee_company ? `, ${i.assignee_company}` : ""}`
      : null;

  return (
    <div className="space-y-6">
      <Link href="/projects" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> All projects</Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">{business ? <Link href={`/businesses/${business.slug}?tab=projects`} className="hover:underline">{business.name}</Link> : "Project"}</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">{project.name}</h1>
          <p className="mt-1 text-sm text-muted">
            {labelFor(project.status)}{project.owner_name ? ` · Lead: ${project.owner_name}` : ""}{project.due_date ? ` · Due ${formatDate(project.due_date, tz)}` : ""}
          </p>
        </div>
        {!canEdit ? <Badge tone="gold">You can update issues assigned to you</Badge> : null}
      </div>
      {project.description ? <p className="max-w-3xl whitespace-pre-line text-sm">{project.description}</p> : null}
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title="Issues" description="Problems, requests and tasks on this project, each with an owner and a due date." action={canEdit ? <a href="#new-issue" className="text-sm font-medium text-navy-700 underline">Log an issue</a> : undefined} />
        <CardBody className="space-y-4">
          <nav className="flex gap-2 text-sm" aria-label="Filter issues">
            {([["open", `Open (${counts.open})`], ["done", `Resolved and closed (${counts.done})`], ["all", "All"]] as const).map(([k, l]) => (
              <Link key={k} href={`/projects/${id}${k === "open" ? "" : `?show=${k}`}`} aria-current={filter === k ? "page" : undefined}
                className={cn("rounded-full border px-3 py-1", filter === k ? "border-navy-900 bg-navy-900 text-ivory-50" : "border-line")}>{l}</Link>
            ))}
          </nav>
          {shown.length === 0 ? <EmptyState title={filter === "open" ? "No open issues" : "Nothing here"}>{canEdit && filter === "open" ? "Log the first one below." : null}</EmptyState> : (
            <ul className="space-y-3">
              {shown.map((i) => {
                const mine = i.assignee_membership_id === office.membership.id;
                const canWork = Boolean(canEdit) || mine;
                const late = isOverdue(i.status, i.due_date, today);
                const ups = (updateRows ?? []).filter((u) => u.issue_id === i.id);
                const assignee = who(i);
                return (
                  <li key={i.id} id={`issue-${i.id}`} className="scroll-mt-24 rounded-lg border border-line p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-navy-900">{i.title}</p>
                        <p className="mt-0.5 text-xs text-muted">
                          {assignee ? `Assigned to ${assignee}` : "Not assigned yet"}
                          {i.due_date ? <> · <span className={late ? "font-medium text-danger" : ""}>{late ? "Overdue, was due" : "Due"} {formatDate(i.due_date, tz)}</span></> : null}
                          {` · Logged by ${byUser.get(i.created_by) ?? "a team member"} on ${formatDate(i.created_at, tz)}`}
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        {i.priority !== "normal" ? <Badge tone={PRIORITY_TONE[i.priority]}>{labelFor(i.priority)}</Badge> : null}
                        <Badge tone={STATUS_TONE[i.status]}>{STATUS_LABEL[i.status]}</Badge>
                      </div>
                    </div>
                    {i.description ? <p className="mt-2 whitespace-pre-line text-sm">{i.description}</p> : null}
                    {ups.length ? (
                      <ol className="mt-3 space-y-2 border-l-2 border-gold-500/40 pl-3 text-sm">
                        {ups.map((u) => (
                          <li key={u.id}><p className="whitespace-pre-line">{u.body}</p><p className="text-xs text-muted">{byUser.get(u.author_id) ?? "Team member"} · {formatDateTime(u.created_at, tz)}</p></li>
                        ))}
                      </ol>
                    ) : null}
                    {canWork ? (
                      <details className="mt-3">
                        <summary className="cursor-pointer text-sm font-medium text-navy-700">Update this issue</summary>
                        <form action={updateIssue} className="mt-3 grid gap-3 sm:grid-cols-3">
                          <input type="hidden" name="id" value={i.id} />
                          <input type="hidden" name="project_id" value={id} />
                          <Field label="Status" htmlFor={`st-${i.id}`}>
                            <Select id={`st-${i.id}`} name="status" defaultValue={i.status}>{ISSUE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</Select>
                          </Field>
                          <Field label="Priority" htmlFor={`pr-${i.id}`}>
                            <Select id={`pr-${i.id}`} name="priority" defaultValue={i.priority}>{ISSUE_PRIORITIES.map((s) => <option key={s} value={s}>{labelFor(s)}</option>)}</Select>
                          </Field>
                          <Field label="Due date" htmlFor={`due-${i.id}`}><Input id={`due-${i.id}`} name="due_date" type="date" defaultValue={i.due_date ?? ""} /></Field>
                          {canEdit ? <AssigneeFields people={people} idPrefix={`as-${i.id}`} issue={i} /> : null}
                          <div className="sm:col-span-3">
                            <Field label="Update (optional)" htmlFor={`note-${i.id}`} hint="What changed, what is next, or what you need.">
                              <Textarea id={`note-${i.id}`} name="note" rows={2} maxLength={4000} />
                            </Field>
                          </div>
                          {canEdit && assignee ? (
                            <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="notify" /> Email {assignee} about this issue</label>
                          ) : null}
                          <div className="flex items-center gap-3 sm:col-span-3"><Button type="submit" size="sm">Save</Button></div>
                        </form>
                        {canEdit ? (
                          <form action={deleteIssue} className="mt-2">
                            <input type="hidden" name="id" value={i.id} />
                            <input type="hidden" name="project_id" value={id} />
                            <button type="submit" className="inline-flex items-center gap-1 text-xs text-muted hover:text-danger"><Trash2 size={12} /> Delete issue</button>
                          </form>
                        ) : null}
                      </details>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      {canEdit ? (
        <Card id="new-issue">
          <CardHeader title="Log an issue" />
          <CardBody>
            <form action={addIssue} className="grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="project_id" value={id} />
              <div className="sm:col-span-2"><Field label="Issue" htmlFor="i-title"><Input id="i-title" name="title" required minLength={2} maxLength={200} placeholder="e.g. Payment page fails on M-Pesa" /></Field></div>
              <div className="sm:col-span-2"><Field label="Details" htmlFor="i-desc"><Textarea id="i-desc" name="description" rows={3} maxLength={8000} /></Field></div>
              <Field label="Priority" htmlFor="i-pr">
                <Select id="i-pr" name="priority" defaultValue="normal">{ISSUE_PRIORITIES.map((s) => <option key={s} value={s}>{labelFor(s)}</option>)}</Select>
              </Field>
              <Field label="Due date" htmlFor="i-due"><Input id="i-due" name="due_date" type="date" /></Field>
              <AssigneeFields people={people} idPrefix="new" />
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="notify" /> Email the person it is assigned to</label>
              <div><Button type="submit">Log issue</Button></div>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
