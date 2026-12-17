import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ACTION_PRIORITIES } from "@doage/core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireFeature, requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { labelFor } from "@/lib/portfolio";
import { AGENT_TASK_STATUSES, nextReview, readRecommendations, readTextList, type AgentTaskStatus } from "@/lib/agents";
import { formatDate, formatDateTime } from "@/lib/utils";
import { cancelAgentTask, followUpAgentTask, recommendationToTask } from "../../actions";

export const metadata = { title: "Team task" };

type Task = {
  id: string; org_id: string; agent_key: string; title: string; brief: string; status: AgentTaskStatus; business_id: string | null; due_date: string | null;
  requested_by: string | null; requested_by_agent: string | null; parent_task_id: string | null; result: string | null; recommendations: unknown;
  disagreements: string | null; evidence_gaps: unknown; created_at: string; completed_at: string | null;
};
type Message = { id: string; from_agent: string | null; from_user: string | null; to_agent: string | null; body: string; created_at: string };

export default async function AgentTaskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const office = await requireOffice();
  requireFeature(office, "agents");
  const tz = office.profile.timezone;
  const { data: t } = await office.supabase.from("agent_tasks").select("*").eq("id", id).maybeSingle<Task>();
  if (!t) notFound();
  const [{ data: agents }, { data: subtasks }, { data: messages }, people] = await Promise.all([
    office.supabase.from("agents").select("key, name").eq("org_id", t.org_id).returns<Array<{ key: string; name: string }>>(),
    office.supabase.from("agent_tasks").select("*").eq("parent_task_id", id).order("created_at").returns<Task[]>(),
    office.supabase.from("agent_messages").select("id, from_agent, from_user, to_agent, body, created_at").eq("task_id", id).order("created_at").returns<Message[]>(),
    listPeople(office),
  ]);
  const name = (k: string | null) => (k ? agents?.find((a) => a.key === k)?.name ?? k : null);
  const person = (uid: string | null) => people.find((p) => p.userId === uid)?.name ?? "A team member";
  const recs = readRecommendations(t.recommendations);
  const gaps = readTextList(t.evidence_gaps);
  const canAct = office.can("agenda.manage") || office.can("agents.configure");
  const open = t.status === "queued" || t.status === "working" || t.status === "needs_input";
  const business = office.businesses.find((b) => b.id === t.business_id);
  const active = people.filter((p) => p.status === "active");

  return (
    <div className="space-y-6">
      <Link href={t.parent_task_id ? `/agents/tasks/${t.parent_task_id}` : "/agents"} className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft size={14} /> {t.parent_task_id ? "Main task" : "AI management team"}
      </Link>
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">{name(t.agent_key)}{business ? ` · ${business.name}` : ""}</p>
        <h1 className="text-2xl sm:text-3xl font-semibold text-navy-900">{t.title}</h1>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
          <Badge tone={AGENT_TASK_STATUSES[t.status].tone}>{AGENT_TASK_STATUSES[t.status].label}</Badge>
          <span>Asked by {t.requested_by_agent ? name(t.requested_by_agent) : person(t.requested_by)} on {formatDateTime(t.created_at, tz)}</span>
          {t.due_date ? <span>· Needed by {formatDate(t.due_date, tz)}</span> : null}
          {t.status === "queued" ? <span>· Next review {nextReview(tz)}</span> : null}
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card><CardHeader title="The brief" /><CardBody><p className="whitespace-pre-line text-sm">{t.brief}</p></CardBody></Card>

      {t.result ? (
        <Card>
          <CardHeader title={t.status === "needs_input" ? "Questions for you" : "Findings"} />
          <CardBody className="space-y-4">
            <div className="whitespace-pre-line text-sm leading-relaxed">{t.result}</div>
            {t.disagreements ? <div><p className="text-sm font-medium text-navy-900">Where the team disagrees</p><p className="whitespace-pre-line text-sm">{t.disagreements}</p></div> : null}
            {gaps.length ? <div><p className="text-sm font-medium text-navy-900">Evidence gaps</p><ul className="list-disc pl-5 text-sm">{gaps.map((g, i) => <li key={i}>{g}</li>)}</ul></div> : null}
          </CardBody>
        </Card>
      ) : null}

      {recs.length ? (
        <Card>
          <CardHeader title="Recommendations" description="Nothing happens until you act. Turn one into a task to put it on someone's list." />
          <CardBody>
            <ol className="space-y-4">
              {recs.map((r, i) => (
                <li key={i} className="rounded-lg border border-line p-4">
                  <p className="font-medium text-navy-900">{i + 1}. {r.title}</p>
                  {r.rationale ? <p className="mt-1 whitespace-pre-line text-sm">{r.rationale}</p> : null}
                  {r.evidence ? <p className="mt-1 text-xs text-muted">Evidence: {r.evidence}</p> : null}
                  {r.owner || r.due_date ? <p className="mt-1 text-xs text-muted">{r.owner ? `Suggested owner: ${r.owner}` : ""}{r.owner && r.due_date ? " · " : ""}{r.due_date ? `By ${formatDate(r.due_date, tz)}` : ""}</p> : null}
                  {office.can("agenda.manage") ? (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-sm font-medium text-navy-700">Make this a task</summary>
                      <form action={recommendationToTask} className="mt-3 grid gap-3 sm:grid-cols-4 sm:items-end">
                        <input type="hidden" name="id" value={t.id} />
                        <input type="hidden" name="index" value={i} />
                        <Field label="Give it to" htmlFor={`r-own-${i}`}>
                          <Select id={`r-own-${i}`} name="owner_membership_id" defaultValue={office.membership.id}>
                            {active.map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}</option>)}
                          </Select>
                        </Field>
                        <Field label="Due" htmlFor={`r-due-${i}`}><Input id={`r-due-${i}`} name="due_date" type="date" defaultValue={r.due_date ?? ""} /></Field>
                        <Field label="Priority" htmlFor={`r-pr-${i}`}>
                          <Select id={`r-pr-${i}`} name="priority" defaultValue="normal">{ACTION_PRIORITIES.map((p) => <option key={p} value={p}>{labelFor(p)}</option>)}</Select>
                        </Field>
                        <div className="flex flex-col gap-2">
                          <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="notify" defaultChecked /> Email them</label>
                          <Button type="submit" size="sm">Create task</Button>
                        </div>
                      </form>
                    </details>
                  ) : null}
                </li>
              ))}
            </ol>
          </CardBody>
        </Card>
      ) : null}

      {(subtasks ?? []).length ? (
        <Card>
          <CardHeader title="Work handed to other directors" />
          <CardBody>
            <ul className="space-y-3">
              {(subtasks ?? []).map((s) => (
                <li key={s.id} className="rounded-lg border border-line p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/agents/tasks/${s.id}`} className="font-medium text-navy-800 hover:underline">{name(s.agent_key)}: {s.title}</Link>
                    <Badge tone={AGENT_TASK_STATUSES[s.status].tone}>{AGENT_TASK_STATUSES[s.status].label}</Badge>
                  </div>
                  {s.result ? <p className="mt-1 line-clamp-4 whitespace-pre-line text-sm text-muted">{s.result}</p> : null}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Conversation" description="Notes between the directors, and your follow-ups." />
        <CardBody className="space-y-4">
          {(messages ?? []).length === 0 ? <p className="text-sm text-muted">No messages yet.</p> : (
            <ol className="space-y-3 text-sm">
              {(messages ?? []).map((m) => (
                <li key={m.id} className={m.from_user ? "rounded-lg bg-ivory-50 p-3" : "border-l-2 border-gold-500/40 pl-3"}>
                  <p className="text-xs font-medium text-navy-800">{m.from_user ? person(m.from_user) : name(m.from_agent)}{m.to_agent ? ` → ${name(m.to_agent)}` : ""} · <span className="font-normal text-muted">{formatDateTime(m.created_at, tz)}</span></p>
                  <p className="mt-1 whitespace-pre-line">{m.body}</p>
                </li>
              ))}
            </ol>
          )}
          {canAct && t.status !== "cancelled" ? (
            <form action={followUpAgentTask} className="grid gap-3 border-t border-line pt-4 sm:grid-cols-3">
              <input type="hidden" name="id" value={t.id} />
              <div className="sm:col-span-2">
                <Field label={t.status === "needs_input" ? "Your answer" : "Follow-up or challenge"} htmlFor="f-body" hint="Sends the task back to the team for the next review.">
                  <Textarea id="f-body" name="body" rows={2} required maxLength={8000} />
                </Field>
              </div>
              <Field label="For" htmlFor="f-to">
                <Select id="f-to" name="to_agent" defaultValue="">
                  <option value="">{name(t.agent_key)}</option>
                  {(agents ?? []).filter((a) => a.key !== t.agent_key).map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
                </Select>
              </Field>
              <div><Button type="submit">Send</Button></div>
            </form>
          ) : null}
        </CardBody>
      </Card>

      {canAct && open && !t.parent_task_id ? (
        <form action={cancelAgentTask}>
          <input type="hidden" name="id" value={t.id} />
          <Button type="submit" variant="outline" size="sm">Cancel this task</Button>
        </form>
      ) : null}
    </div>
  );
}
