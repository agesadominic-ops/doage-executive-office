import Link from "next/link";
import { todayIn } from "@doage/core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { DOC_STATUS } from "@/lib/strategy-docs";
import { uploadStrategy } from "../actions";

export const metadata = { title: "Upload a strategy" };

type PlanRow = { id: string; year: number; title: string; status: string; business_id: string | null };
type DocRow = { id: string; title: string; kind: string; role_title: string | null; status: string; alignment_score: number | null; created_at: string; plan_id: string; uploaded_by: string };

export default async function UploadStrategyPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const manager = office.can("decisions.approve") || office.can("org.admin");
  const year = Number(todayIn(office.profile.timezone).slice(0, 4));
  const [{ data: planData }, { data: docData }] = await Promise.all([
    office.supabase.from("strategy_plans").select("id, year, title, status, business_id").eq("org_id", office.org.id).neq("status", "closed")
      .order("year", { ascending: false }).order("created_at").returns<PlanRow[]>(),
    office.supabase.from("strategy_documents").select("id, title, kind, role_title, status, alignment_score, created_at, plan_id, uploaded_by")
      .eq("org_id", office.org.id).order("created_at", { ascending: false }).limit(50).returns<DocRow[]>(),
  ]);
  const plans = planData ?? [];
  const docs = docData ?? [];
  const bizName = new Map(office.businesses.map((b) => [b.id, b.name]));
  const planLabel = (p: PlanRow) => `${p.year} · ${p.title}${p.business_id ? ` (${bizName.get(p.business_id) ?? "business"})` : ""}`;
  const preferred = plans.find((p) => p.id === query.plan) ?? plans.find((p) => p.year === year && !p.business_id && p.status === "active") ?? plans[0];
  const canUpload = manager || plans.length > 0;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Strategy</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Upload a strategy</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Drop in the strategy document as it is. The Executive Assistant reads it, drafts the goals and KPIs, and links each leader&apos;s goals to the group goals they support. You check the draft before anything joins the plan.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      {canUpload ? (
        <Card>
          <CardBody>
            <form action={uploadStrategy} className="grid gap-4 sm:grid-cols-2">
              {manager ? (
                <div className="sm:col-span-2">
                  <Field label="This is" htmlFor="kind" help="The group strategy is the one every other strategy mirrors. A leader's strategy is checked against it.">
                    <Select id="kind" name="kind" defaultValue="master">
                      <option value="master">The group strategy (everyone else mirrors it)</option>
                      <option value="cascade">A leader&apos;s own strategy (mirrors the group strategy)</option>
                    </Select>
                  </Field>
                </div>
              ) : <input type="hidden" name="kind" value="cascade" />}
              <Field label="Plan" htmlFor="plan_id" help={manager ? "Pick the year's plan, or start a new one." : "The plan your strategy supports."}>
                <Select id="plan_id" name="plan_id" defaultValue={preferred?.id ?? "new"}>
                  {plans.map((p) => <option key={p.id} value={p.id}>{planLabel(p)}</option>)}
                  {manager ? <option value="new">Start a new plan…</option> : null}
                </Select>
              </Field>
              <Field label="Your role (optional)" htmlFor="role_title" help="Shown with your strategy, e.g. GCOO or MD South Africa.">
                <Input id="role_title" name="role_title" placeholder="e.g. GCOO, MD South Africa" maxLength={120} />
              </Field>
              {manager ? (
                <>
                  <Field label="Year (for a new plan)" htmlFor="year" help={false}><Input id="year" name="year" type="number" min={2000} max={2100} defaultValue={plans.some((p) => p.year === year) ? year + 1 : year} /></Field>
                  <Field label="For (for a new plan)" htmlFor="business_id" help={false}>
                    <Select id="business_id" name="business_id" defaultValue="">
                      <option value="">Whole group</option>
                      {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </Select>
                  </Field>
                </>
              ) : null}
              <div className="sm:col-span-2">
                <Field label="Strategy document" htmlFor="file" hint="PDF, Word, PowerPoint, Excel or text, up to 4 MB." help={false}>
                  <Input id="file" name="file" type="file" accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv" />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label="Or paste the text" htmlFor="text" help={false}>
                  <Textarea id="text" name="text" rows={5} placeholder="Paste the strategy here if you don't have a file." />
                </Field>
              </div>
              <div className="sm:col-span-2"><Button type="submit">Upload strategy</Button></div>
            </form>
          </CardBody>
        </Card>
      ) : (
        <EmptyState title="No plan to mirror yet">The group strategy needs to be uploaded first. You&apos;ll be able to add yours once it is in.</EmptyState>
      )}

      <Card>
        <CardHeader title={manager ? "Strategy documents" : "Your strategy documents"} />
        <CardBody>
          {docs.length ? (
            <ul className="divide-y divide-line/60">
              {docs.map((d) => {
                const st = DOC_STATUS[d.status] ?? DOC_STATUS.waiting!;
                return (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <Link href={`/strategy/documents/${d.id}`} className="font-medium text-navy-800 hover:underline">
                      {d.title}{d.role_title ? <span className="font-normal text-muted"> · {d.role_title}</span> : null}
                    </Link>
                    <span className="flex items-center gap-2 text-xs text-muted">
                      {d.kind === "master" ? "Group strategy" : d.alignment_score !== null ? `${d.alignment_score}% aligned` : "Leader's strategy"}
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-sm text-muted">Nothing uploaded yet.</p>}
        </CardBody>
      </Card>
    </div>
  );
}
