import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireFeature, requireOffice } from "@/lib/context";
import { AGENT_TASK_STATUSES, nextReview, type AgentTaskStatus } from "@/lib/agents";
import { formatDateTime } from "@/lib/utils";
import { giveAgentTask } from "./actions";

export const metadata = { title: "AI management team" };

type Agent = { key: string; name: string; mandate: string; enabled: boolean };
type Task = { id: string; agent_key: string; title: string; status: AgentTaskStatus; parent_task_id: string | null; requested_by_agent: string | null; created_at: string; completed_at: string | null };

export default async function AgentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  requireFeature(office, "agents");
  const tz = office.profile.timezone;
  const [{ data: agents }, { data: tasks }] = await Promise.all([
    office.supabase.from("agents").select("key, name, mandate, enabled").eq("org_id", office.org.id).order("created_at").returns<Agent[]>(),
    office.supabase.from("agent_tasks").select("id, agent_key, title, status, parent_task_id, requested_by_agent, created_at, completed_at")
      .eq("org_id", office.org.id).order("created_at", { ascending: false }).limit(300).returns<Task[]>(),
  ]);
  const all = tasks ?? [];
  const top = all.filter((t) => !t.parent_task_id).slice(0, 15);
  const name = (k: string) => agents?.find((a) => a.key === k)?.name ?? k;
  const canAsk = office.can("agenda.manage") || office.can("agents.configure");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">AI Executive Committee</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">AI management team</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Fourteen directors who research, analyse and recommend. Give one a task, or give it to the Chief of Staff to bring in the right people.
            They work at each review ({nextReview(tz)} next) and pass work to each other. They never approve, send or commit anything.
          </p>
        </div>
        {canAsk ? <a href="#ask" className="text-sm font-medium text-navy-700 underline">Give the team a task</a> : null}
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title="Recent work" />
        <CardBody>
          {top.length === 0 ? <EmptyState title="No tasks yet">{canAsk ? "Give the team its first task below." : null}</EmptyState> : (
            <ul className="divide-y divide-line/60">
              {top.map((t) => {
                const helpers = new Set(all.filter((s) => s.parent_task_id === t.id).map((s) => s.agent_key));
                return (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div className="min-w-0">
                      <Link href={`/agents/tasks/${t.id}`} className="font-medium text-navy-800 hover:underline">{t.title}</Link>
                      <p className="text-xs text-muted">
                        {name(t.agent_key)}{helpers.size ? ` with ${[...helpers].map(name).join(", ")}` : ""} · {formatDateTime(t.created_at, tz)}
                      </p>
                    </div>
                    <Badge tone={AGENT_TASK_STATUSES[t.status].tone}>{AGENT_TASK_STATUSES[t.status].label}</Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(agents ?? []).map((a) => {
          const theirs = all.filter((t) => t.agent_key === a.key);
          const open = theirs.filter((t) => t.status === "queued" || t.status === "working" || t.status === "needs_input").length;
          const finished = theirs.filter((t) => t.status === "done").length;
          return (
            <Link key={a.key} href={`/agents/${a.key}`} className="rounded-xl border border-line bg-white p-4 transition hover:border-gold-500">
              <p className="flex items-center justify-between gap-2 font-medium text-navy-900">{a.name}{!a.enabled ? <Badge>Paused</Badge> : null}</p>
              <p className="mt-1 line-clamp-3 text-xs text-muted">{a.mandate}</p>
              <p className="mt-2 text-xs text-navy-700">{open} open · {finished} done</p>
            </Link>
          );
        })}
      </div>

      {canAsk ? (
        <Card id="ask">
          <CardHeader title="Give the team a task" description="Research, analysis, a plan, a draft, a second opinion. Results come back here with recommendations, disagreements and evidence gaps." />
          <CardBody>
            <form action={giveAgentTask} className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Field label="What do you need?" htmlFor="a-brief"><Textarea id="a-brief" name="brief" rows={4} required maxLength={8000} placeholder="e.g. Should Prova go to Uganda or Tanzania first next year? Look at our pipeline, partners and costs." /></Field>
              </div>
              <Field label="Short title (optional)" htmlFor="a-title"><Input id="a-title" name="title" maxLength={300} /></Field>
              <Field label="Who takes it" htmlFor="a-agent" hint="The Chief of Staff brings in the directors it needs.">
                <Select id="a-agent" name="agent_key" defaultValue="chief_of_staff">
                  {(agents ?? []).filter((a) => a.enabled).map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
                </Select>
              </Field>
              <Field label="Business (optional)" htmlFor="a-biz" hint="Everyone who can see the business sees the work.">
                <Select id="a-biz" name="business_id" defaultValue={office.selectedBusiness?.id ?? ""}>
                  <option value="">None (private to you)</option>
                  {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
              <Field label="Needed by (optional)" htmlFor="a-due"><Input id="a-due" name="due_date" type="date" /></Field>
              <div><Button type="submit">Give the task</Button></div>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
