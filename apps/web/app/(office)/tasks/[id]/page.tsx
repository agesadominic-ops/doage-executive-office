import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ACTION_STATUSES, isOverdue, todayIn, type ActionStatus } from "@doage/core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { labelFor } from "@/lib/portfolio";
import { formatDate, formatDateTime } from "@/lib/utils";
import { updateTask } from "../actions";

export const metadata = { title: "Task" };

type Task = {
  id: string; title: string; description: string | null; status: ActionStatus; priority: string; due_date: string | null;
  business_id: string | null; owner_membership_id: string | null; owner_label: string | null; created_by: string; created_at: string; completed_at: string | null;
};
type Update = { id: string; body: string; author_id: string; created_at: string };

export default async function TaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const [{ data: t }, { data: updates }, people] = await Promise.all([
    office.supabase.from("action_items").select("id, title, description, status, priority, due_date, business_id, owner_membership_id, owner_label, created_by, created_at, completed_at").eq("id", id).maybeSingle<Task>(),
    office.supabase.from("action_item_updates").select("id, body, author_id, created_at").eq("action_item_id", id).order("created_at").returns<Update[]>(),
    listPeople(office),
  ]);
  if (!t) notFound();
  const owner = people.find((p) => p.membershipId === t.owner_membership_id);
  const delegator = people.find((p) => p.userId === t.created_by);
  const isOwner = t.owner_membership_id === office.membership.id;
  const canChange = isOwner || office.can("agenda.manage");
  const late = isOverdue(t, todayIn(tz));
  const other = isOwner ? delegator : owner;
  const showNotify = other && other.userId !== office.user.id;
  const business = office.businesses.find((b) => b.id === t.business_id);

  return (
    <div className="space-y-6">
      <Link href="/tasks" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> Tasks</Link>
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">{business?.name ?? "Task"}</p>
        <h1 className="text-2xl sm:text-3xl font-semibold text-navy-900">{t.title}</h1>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
          <Badge tone={t.status === "done" ? "good" : t.status === "blocked" ? "bad" : "gold"}>{labelFor(t.status)}</Badge>
          {t.priority !== "normal" ? <Badge tone={t.priority === "critical" ? "bad" : t.priority === "high" ? "warn" : "neutral"}>{labelFor(t.priority)}</Badge> : null}
          <span>With {owner?.name ?? t.owner_label ?? "nobody yet"}</span>
          <span>· From {delegator?.name ?? "a team member"}</span>
          {t.due_date ? <span className={late ? "font-medium text-danger" : ""}>· {late ? "Overdue, was due" : "Due"} {formatDate(t.due_date, tz)}</span> : null}
          {t.completed_at ? <span>· Done {formatDateTime(t.completed_at, tz)}</span> : null}
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}
      {t.description ? (
        <Card><CardHeader title="Instructions" /><CardBody><p className="whitespace-pre-line text-sm">{t.description}</p></CardBody></Card>
      ) : null}

      <Card>
        <CardHeader title="Updates" />
        <CardBody className="space-y-4">
          {(updates ?? []).length === 0 ? <p className="text-sm text-muted">No updates yet.</p> : (
            <ol className="space-y-3 border-l-2 border-gold-500/40 pl-3 text-sm">
              {(updates ?? []).map((u) => (
                <li key={u.id}><p className="whitespace-pre-line">{u.body}</p><p className="text-xs text-muted">{people.find((p) => p.userId === u.author_id)?.name ?? "Team member"} · {formatDateTime(u.created_at, tz)}</p></li>
              ))}
            </ol>
          )}
          <form action={updateTask} className="grid gap-3 border-t border-line pt-4 sm:grid-cols-3">
            <input type="hidden" name="id" value={t.id} />
            {canChange ? (
              <Field label="Status" htmlFor="t-status">
                <Select id="t-status" name="status" defaultValue={t.status}>{ACTION_STATUSES.map((s) => <option key={s} value={s}>{labelFor(s)}</option>)}</Select>
              </Field>
            ) : null}
            <div className={canChange ? "sm:col-span-2" : "sm:col-span-3"}>
              <Field label="Update" htmlFor="t-note" hint={isOwner ? "What you did, what is next, or what you need." : "A question, a nudge or extra instructions."}>
                <Textarea id="t-note" name="note" rows={2} maxLength={4000} />
              </Field>
            </div>
            {showNotify ? <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="notify" defaultChecked={isOwner} /> Email {other.name}</label> : null}
            <div><Button type="submit">Save</Button></div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
