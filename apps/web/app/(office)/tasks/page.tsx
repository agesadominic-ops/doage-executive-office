import Link from "next/link";
import { ACTION_PRIORITIES, isOverdue, todayIn, type ActionStatus } from "@doage/core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { labelFor } from "@/lib/portfolio";
import { cn, formatDate } from "@/lib/utils";
import { delegateTask } from "./actions";

export const metadata = { title: "Tasks" };

type Task = {
  id: string; title: string; status: ActionStatus; priority: string; due_date: string | null; business_id: string | null;
  owner_membership_id: string | null; owner_label: string | null; created_by: string; updated_at: string;
};
const OPEN: ActionStatus[] = ["open", "in_progress", "blocked"];
const TONE: Record<ActionStatus, "neutral" | "good" | "warn" | "bad" | "gold"> = { open: "gold", in_progress: "neutral", blocked: "bad", done: "good", cancelled: "neutral" };

export default async function TasksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const today = todayIn(tz);
  const canDelegate = office.can("agenda.manage");
  const tab = query.tab === "delegated" && canDelegate ? "delegated" : query.tab === "team" && canDelegate ? "team" : "mine";
  const showDone = query.show === "done";

  const [people, { data: rows }] = await Promise.all([
    listPeople(office),
    office.supabase.from("action_items").select("id, title, status, priority, due_date, business_id, owner_membership_id, owner_label, created_by, updated_at")
      .eq("org_id", office.org.id).eq("owner_type", "human").order("due_date", { ascending: true, nullsFirst: false }).limit(1000).returns<Task[]>(),
  ]);
  const all = rows ?? [];
  const name = (id: string | null) => people.find((p) => p.membershipId === id)?.name ?? null;
  const byUser = (uid: string) => people.find((p) => p.userId === uid)?.name ?? "Someone";
  const isOpen = (t: Task) => OPEN.includes(t.status);
  const mine = all.filter((t) => t.owner_membership_id === office.membership.id);
  const delegated = all.filter((t) => t.created_by === office.user.id && t.owner_membership_id && t.owner_membership_id !== office.membership.id);
  const list = (tab === "mine" ? mine : delegated).filter((t) => (showDone ? !isOpen(t) : isOpen(t)));
  const active = people.filter((p) => p.status === "active");
  const team = active.map((p) => {
    const theirs = all.filter((t) => t.owner_membership_id === p.membershipId);
    const open = theirs.filter(isOpen);
    return { p, open: open.length, overdue: open.filter((t) => isOverdue(t, today)).length, blocked: open.filter((t) => t.status === "blocked").length, done7: theirs.filter((t) => t.status === "done" && Date.now() - new Date(t.updated_at).getTime() < 7 * 864e5).length };
  });

  const tabs = [["mine", `My tasks (${mine.filter(isOpen).length})`], ...(canDelegate ? [["delegated", `I delegated (${delegated.filter(isOpen).length})`], ["team", "Team workload"]] : [])] as const;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Executive Office</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Tasks</h1>
          <p className="mt-1 text-sm text-muted">Hand work to your assistants and team, and see where everything stands.</p>
        </div>
        <div className="flex gap-4">
          <a href="/export/tasks" download className="text-sm font-medium text-navy-700 underline">Download Excel</a>
          {canDelegate ? <a href="#delegate" className="text-sm font-medium text-navy-700 underline">Delegate a task</a> : null}
        </div>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <nav className="flex flex-wrap gap-2 text-sm" aria-label="Task views">
        {tabs.map(([k, l]) => (
          <Link key={k} href={`/tasks${k === "mine" ? "" : `?tab=${k}`}`} aria-current={tab === k ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1", tab === k ? "border-navy-900 bg-navy-900 text-ivory-50" : "border-line")}>{l}</Link>
        ))}
      </nav>

      {tab === "team" ? (
        <Card>
          <CardHeader title="Team workload" description="Open work per person. Overdue and blocked tasks need a nudge or a hand." />
          <CardBody>
            <ul className="divide-y divide-line/60">
              {team.map(({ p, open, overdue, blocked, done7 }) => (
                <li key={p.membershipId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span className="font-medium text-navy-800">{p.name}{p.title ? <span className="font-normal text-muted"> · {p.title}</span> : null}</span>
                  <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    {open} open
                    {overdue ? <Badge tone="warn">{overdue} overdue</Badge> : null}
                    {blocked ? <Badge tone="bad">{blocked} blocked</Badge> : null}
                    <span>{done7} done this week</span>
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : (
        <Card>
          <CardHeader
            title={tab === "mine" ? "Given to you" : "Handed to others"}
            action={<Link href={`/tasks?${tab === "mine" ? "" : "tab=delegated&"}${showDone ? "" : "show=done"}`} className="text-xs text-navy-900 underline">{showDone ? "Show open" : "Show done"}</Link>}
          />
          <CardBody>
            {list.length === 0 ? (
              <EmptyState title={showDone ? "Nothing finished yet" : tab === "mine" ? "Nothing waiting on you" : "Nothing delegated yet"}>
                {tab === "delegated" && !showDone ? "Use the form below to hand something over." : null}
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line/60">
                {list.map((t) => {
                  const late = isOverdue(t, today);
                  return (
                    <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                      <div className="min-w-0">
                        <Link href={`/tasks/${t.id}`} className="font-medium text-navy-800 hover:underline">{t.title}</Link>
                        <p className="text-xs text-muted">
                          {tab === "mine" ? `From ${byUser(t.created_by)}` : `With ${name(t.owner_membership_id) ?? t.owner_label ?? "someone"}`}
                          {t.business_id ? ` · ${office.businesses.find((b) => b.id === t.business_id)?.name ?? ""}` : ""}
                          {t.due_date ? <> · <span className={late ? "font-medium text-danger" : ""}>{late ? "Overdue, was due" : "Due"} {formatDate(t.due_date, tz)}</span></> : " · No due date"}
                        </p>
                      </div>
                      <span className="flex gap-1.5">
                        {t.priority === "high" || t.priority === "critical" ? <Badge tone={t.priority === "critical" ? "bad" : "warn"}>{labelFor(t.priority)}</Badge> : null}
                        <Badge tone={TONE[t.status]}>{labelFor(t.status)}</Badge>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>
      )}

      {canDelegate ? (
        <Card id="delegate">
          <CardHeader title="Delegate a task" description="The person sees it under My tasks, can update its status and report back to you." />
          <CardBody>
            <form action={delegateTask} className="grid gap-4 sm:grid-cols-2">
              <Field label="Give it to" htmlFor="d-owner">
                <Select id="d-owner" name="owner_membership_id" required defaultValue="">
                  <option value="" disabled>Choose a person</option>
                  {active.map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}{p.membershipId === office.membership.id ? " (me)" : ""}</option>)}
                </Select>
              </Field>
              <Field label="Due date" htmlFor="d-due"><Input id="d-due" name="due_date" type="date" /></Field>
              <div className="sm:col-span-2"><Field label="What needs doing" htmlFor="d-title"><Input id="d-title" name="title" required minLength={2} maxLength={300} placeholder="e.g. Send Beem our KRA PIN and get the invoice corrected" /></Field></div>
              <div className="sm:col-span-2"><Field label="Instructions" htmlFor="d-desc" hint="Context, links and what done looks like."><Textarea id="d-desc" name="description" rows={3} maxLength={8000} /></Field></div>
              <Field label="Priority" htmlFor="d-pr">
                <Select id="d-pr" name="priority" defaultValue="normal">{ACTION_PRIORITIES.map((p) => <option key={p} value={p}>{labelFor(p)}</option>)}</Select>
              </Field>
              <Field label="Business (optional)" htmlFor="d-biz">
                <Select id="d-biz" name="business_id" defaultValue={office.selectedBusiness?.id ?? ""}>
                  <option value="">None</option>
                  {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="notify" defaultChecked /> Email them the task</label>
              <div><Button type="submit">Delegate</Button></div>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
