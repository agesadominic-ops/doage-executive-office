import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Textarea } from "@/components/ui/field";
import { requireFeature, requireOffice } from "@/lib/context";
import { AGENT_TASK_STATUSES, isAgentKey, type AgentTaskStatus } from "@/lib/agents";
import { formatDateTime } from "@/lib/utils";
import { updateAgent } from "../actions";

export const metadata = { title: "Agent" };

type Agent = { key: string; name: string; mandate: string; instructions: string | null; business_ids: string[]; enabled: boolean };
type Task = { id: string; title: string; status: AgentTaskStatus; parent_task_id: string | null; created_at: string; completed_at: string | null; requested_by_agent: string | null };

export default async function AgentPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ key }, query] = await Promise.all([params, searchParams]);
  if (!isAgentKey(key)) notFound();
  const office = await requireOffice();
  requireFeature(office, "agents");
  const tz = office.profile.timezone;
  const [{ data: agent }, { data: tasks }] = await Promise.all([
    office.supabase.from("agents").select("key, name, mandate, instructions, business_ids, enabled").eq("org_id", office.org.id).eq("key", key).maybeSingle<Agent>(),
    office.supabase.from("agent_tasks").select("id, title, status, parent_task_id, created_at, completed_at, requested_by_agent").eq("org_id", office.org.id).eq("agent_key", key)
      .order("created_at", { ascending: false }).limit(100).returns<Task[]>(),
  ]);
  if (!agent) notFound();
  const canConfigure = office.can("agents.configure");
  const scope = agent.business_ids.length ? office.businesses.filter((b) => agent.business_ids.includes(b.id)).map((b) => b.name).join(", ") : "All businesses";

  return (
    <div className="space-y-6">
      <Link href="/agents" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> AI management team</Link>
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">AI management team</p>
        <h1 className="flex flex-wrap items-center gap-3 text-3xl font-semibold text-navy-900">{agent.name}{!agent.enabled ? <Badge>Paused</Badge> : null}</h1>
        <p className="mt-2 max-w-2xl text-sm">{agent.mandate}</p>
        <p className="mt-1 text-xs text-muted">Works on: {scope}</p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title="Record of work" description={`${(tasks ?? []).filter((t) => t.status === "done").length} tasks finished`} />
        <CardBody>
          {(tasks ?? []).length === 0 ? <EmptyState title="No work yet" /> : (
            <ul className="divide-y divide-line/60">
              {(tasks ?? []).map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <Link href={`/agents/tasks/${t.id}`} className="font-medium text-navy-800 hover:underline">{t.title}</Link>
                    <p className="text-xs text-muted">{t.parent_task_id ? "Brought in by a colleague · " : ""}{formatDateTime(t.completed_at ?? t.created_at, tz)}</p>
                  </div>
                  <Badge tone={AGENT_TASK_STATUSES[t.status].tone}>{AGENT_TASK_STATUSES[t.status].label}</Badge>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      {canConfigure ? (
        <Card>
          <CardHeader title="Settings" description="Standing instructions and which businesses this director may work on." />
          <CardBody>
            <form action={updateAgent} className="space-y-4">
              <input type="hidden" name="key" value={agent.key} />
              <Field label="Standing instructions" htmlFor="ag-instr" hint="e.g. Always compare against last year's numbers. Keep answers under one page.">
                <Textarea id="ag-instr" name="instructions" rows={3} maxLength={4000} defaultValue={agent.instructions ?? ""} />
              </Field>
              <fieldset>
                <legend className="text-sm font-medium text-navy-900">Businesses (none ticked means all)</legend>
                <div className="mt-2 flex flex-wrap gap-4 text-sm">
                  {office.businesses.map((b) => (
                    <label key={b.id} className="flex items-center gap-2"><input type="checkbox" name="business_ids" value={b.id} defaultChecked={agent.business_ids.includes(b.id)} /> {b.name}</label>
                  ))}
                </div>
              </fieldset>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={agent.enabled} /> Active (untick to pause this director)</label>
              <Button type="submit">Save</Button>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
