import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { requireOffice } from "@/lib/context";
import { formatFigure, LEVELS } from "@/lib/strategy";
import { ALIGNMENT, DOC_STATUS, readDraft, type DraftGoal } from "@/lib/strategy-docs";
import { confirmStrategyDraft, deleteStrategyDocument, redoStrategyDraft } from "../../actions";

export const metadata = { title: "Strategy document" };

type Doc = {
  id: string; plan_id: string; kind: "master" | "cascade"; title: string; role_title: string | null; status: string; draft: unknown;
  alignment_score: number | null; review_note: string | null; file_name: string | null; storage_path: string | null; uploaded_by: string; created_at: string;
};

export default async function StrategyDocumentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const office = await requireOffice();
  const { data: doc } = await office.supabase.from("strategy_documents")
    .select("id, plan_id, kind, title, role_title, status, draft, alignment_score, review_note, file_name, storage_path, uploaded_by, created_at")
    .eq("id", id).maybeSingle<Doc>();
  if (!doc) notFound();
  const [{ data: plan }, { data: goals }, signed] = await Promise.all([
    office.supabase.from("strategy_plans").select("id, year, title, locked_at").eq("id", doc.plan_id).single<{ id: string; year: number; title: string; locked_at: string | null }>(),
    office.supabase.from("strategy_objectives").select("id, title").eq("plan_id", doc.plan_id).returns<{ id: string; title: string }[]>(),
    doc.storage_path ? office.supabase.storage.from("strategy-docs").createSignedUrl(doc.storage_path, 3600) : Promise.resolve({ data: null }),
  ]);
  const goalTitle = new Map((goals ?? []).map((g) => [g.id, g.title]));
  const draft = readDraft(doc.draft);
  const rawCount = Array.isArray((doc.draft as { objectives?: unknown[] } | null)?.objectives) ? (doc.draft as { objectives: unknown[] }).objectives.length : 0;
  const status = DOC_STATUS[doc.status] ?? DOC_STATUS.waiting!;
  const manager = office.can("decisions.approve") || office.can("org.admin");
  const lockedForMe = Boolean(plan?.locked_at) && !office.can("org.owner");
  const cascade = doc.kind === "cascade";
  const byIndex = new Map(draft.goals.map((g) => [g.index, g]));
  const levelLabel = (key: string) => LEVELS.find((l) => l.key === key)?.label ?? key;

  function supports(g: DraftGoal) {
    if (g.parentIndex !== null) return `Under: ${byIndex.get(g.parentIndex)?.title ?? "an earlier goal"}`;
    if (g.parentId) return `Supports: ${goalTitle.get(g.parentId) ?? "a goal that has since been removed"}`;
    return cascade ? "Supports no group goal" : "Top-level goal";
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">
            {cascade ? "Leader's strategy" : "Group strategy"}{plan ? ` · ${plan.year} · ${plan.title}` : ""}
          </p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">{doc.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            {doc.role_title ? <span>{doc.role_title}</span> : null}
            <Badge tone={status.tone}>{status.label}</Badge>
            {signed.data?.signedUrl ? <a href={signed.data.signedUrl} className="font-medium text-navy-700 underline" target="_blank" rel="noreferrer">Open {doc.file_name ?? "the file"}</a> : null}
          </p>
        </div>
        <Link href="/strategy/upload" className="text-sm font-medium text-navy-700 underline">All strategy documents</Link>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      {doc.status === "waiting" ? (
        <Notice tone="info">Waiting to be read. The draft of goals and KPIs arrives with the next review, which runs three times a day (around 7 AM, 1 PM and 6 PM). You&apos;ll get an alert when it is ready.</Notice>
      ) : null}
      {doc.status === "failed" ? (
        <Notice tone="error">{doc.review_note ?? "The document could not be read."} Upload a version with selectable text, or paste the text, or try again.</Notice>
      ) : null}
      {doc.status === "confirmed" && plan ? (
        <Notice tone="success">This strategy is in the plan. <Link href={`/strategy/${plan.id}`} className="underline">Open {plan.title}</Link>.</Notice>
      ) : null}

      {doc.status === "drafted" || doc.status === "confirmed" ? (
        <>
          {cascade && draft.score !== null ? (
            <Card className="overflow-hidden">
              <div className="grid gap-4 bg-navy-900 px-5 py-6 text-ivory-50 sm:grid-cols-[auto_1fr] sm:items-center sm:px-7">
                <div>
                  <p className="text-xs uppercase tracking-[0.14em] text-gold-400">Mirrors the group strategy</p>
                  <p className="mt-1 font-display text-6xl font-semibold tabular-nums">{draft.score}%</p>
                </div>
                <div className="space-y-2 text-sm">
                  {draft.summary ? <p>{draft.summary}</p> : null}
                  {draft.gaps.length ? (
                    <div>
                      <p className="font-medium text-gold-400">Gaps</p>
                      <ul className="list-disc pl-5 text-ivory-50/85">{draft.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
                    </div>
                  ) : null}
                </div>
              </div>
            </Card>
          ) : draft.summary ? <Notice tone="info">{draft.summary}</Notice> : null}

          <Card>
            <CardHeader title={doc.status === "drafted" ? "Draft goals and KPIs" : "What it added"}
              description={doc.status === "drafted" ? "Untick anything you don't want. Goals are owned by the person who uploaded the strategy." : undefined} />
            <CardBody>
              <form action={confirmStrategyDraft} className="space-y-4">
                <input type="hidden" name="id" value={doc.id} />
                <input type="hidden" name="count" value={rawCount} />
                <ul className="space-y-3">
                  {draft.goals.map((g) => {
                    const al = g.alignment ? ALIGNMENT[g.alignment] : null;
                    return (
                      <li key={g.index} className={`rounded-lg border border-line p-3 ${g.parentIndex !== null ? "ml-6" : ""}`}>
                        <label className="flex items-start gap-3">
                          {doc.status === "drafted" ? (
                            <input type="checkbox" name="keep" value={g.index} defaultChecked={!(cascade && !g.parentId && g.parentIndex === null)} className="mt-1 h-4 w-4 accent-navy-800" />
                          ) : null}
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <Badge tone="neutral">{levelLabel(g.level)}</Badge>
                              <span className="font-semibold text-ink">{g.title}</span>
                              {al ? <Badge tone={al.tone}>{al.label}</Badge> : null}
                            </span>
                            <span className="mt-1 block text-xs text-muted">{supports(g)}</span>
                            {g.description ? <span className="mt-1 block text-sm text-ink/80">{g.description}</span> : null}
                            {g.note ? <span className="mt-1 block text-xs italic text-muted">{g.note}</span> : null}
                            {g.kpis.length ? (
                              <span className="mt-2 block space-y-0.5 text-sm">
                                {g.kpis.map((k) => (
                                  <span key={k.name} className="block">KPI: {k.name} · target {formatFigure(k.annual_target, k.unit, k.currency)} for the year</span>
                                ))}
                              </span>
                            ) : null}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {doc.status === "drafted" ? (
                  lockedForMe ? (
                    <Notice tone="info">The targets for this plan are locked, so the owner needs to add this strategy. They have been told it is ready.</Notice>
                  ) : (
                    <Button type="submit">Add to the plan</Button>
                  )
                ) : null}
              </form>
            </CardBody>
          </Card>
        </>
      ) : null}

      <div className="flex flex-wrap gap-3">
        {doc.status === "drafted" || doc.status === "failed" ? (
          <form action={redoStrategyDraft}>
            <input type="hidden" name="id" value={doc.id} />
            <Button type="submit" variant="outline" size="sm">{doc.status === "failed" ? "Try again" : "Make a fresh draft"}</Button>
          </form>
        ) : null}
        {doc.uploaded_by === office.user.id || manager ? (
          <form action={deleteStrategyDocument}>
            <input type="hidden" name="id" value={doc.id} />
            <Button type="submit" variant="ghost" size="sm" className="text-danger">Remove this document</Button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
