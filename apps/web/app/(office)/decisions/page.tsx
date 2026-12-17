import Link from "next/link";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { AskCommittee } from "@/components/office/ask-committee";
import { requireFeature, requireOffice } from "@/lib/context";
import { DECISION_STATUSES, nextReview, type DecisionOption, type DecisionStatus } from "@/lib/decisions";
import { formatDate } from "@/lib/utils";
import { askCommittee } from "./actions";

export const metadata = { title: "Decision Room" };

type Row = {
  id: string; title: string; question: string; status: DecisionStatus; business_id: string | null; deadline: string | null;
  options: DecisionOption[]; chosen_option: number | null; updated_at: string; committee_opinions: Array<{ count: number }>;
};

const TABS = [
  ["open", "Open", ["in_review", "deferred"]],
  ["drafts", "Drafts", ["draft"]],
  ["decided", "Done", ["approved", "rejected", "withdrawn", "noted"]],
] as const;

export default async function DecisionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  requireFeature(office, "committee");
  const tab = TABS.find((t) => t[0] === query.tab) ?? TABS[0];
  let q = office.supabase
    .from("decisions")
    .select("id, title, question, status, business_id, deadline, options, chosen_option, updated_at, committee_opinions(count)")
    .eq("org_id", office.org.id)
    .in("status", [...tab[2]])
    .order("updated_at", { ascending: false })
    .limit(100);
  if (office.selectedBusiness) q = q.eq("business_id", office.selectedBusiness.id);
  const { data } = await q.returns<Row[]>();
  const rows = data ?? [];
  const reviewAt = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" }).format(nextReview());
  const businessName = (id: string | null) => office.businesses.find((b) => b.id === id)?.name ?? null;

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">AI Executive Committee</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Decision Room</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Tell the committee what is on your mind. Finance, legal and risk, operations, strategy, people, communications
          and the Chief of Staff each look at it, suggest options and give their view. They only advise: nothing is decided until you decide.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card id="new" className="border-gold-500">
        <CardHeader title="What is on your mind?" description={`No options or forms needed. Add a photo or a document if it helps. Views arrive with the next review, around ${reviewAt}.`} />
        <CardBody>
          <AskCommittee action={askCommittee} businesses={office.businesses.map((b) => ({ id: b.id, name: b.name }))} defaultBusiness={office.selectedBusiness?.id ?? ""} />
        </CardBody>
      </Card>

      <nav className="flex gap-1 border-b border-line" aria-label="Decision lists">
        {TABS.map(([key, label]) => (
          <Link key={key} href={key === "open" ? "/decisions" : `/decisions?tab=${key}`} aria-current={tab[0] === key ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab[0] === key ? "border-gold-500 font-medium text-navy-900" : "border-transparent text-muted hover:text-ink"}`}>
            {label}
          </Link>
        ))}
      </nav>

      <Card>
        <CardBody>
          {rows.length === 0 ? (
            <EmptyState title={tab[0] === "open" ? "Nothing with the committee" : tab[0] === "drafts" ? "No drafts" : "Nothing done yet"}>
              {tab[0] === "open" ? "Write what is on your mind above." : null}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((d) => {
                const opinions = d.committee_opinions[0]?.count ?? 0;
                const s = DECISION_STATUSES[d.status];
                return (
                  <li key={d.id} className="relative py-3.5">
                    <Link href={`/decisions/${d.id}`} className="text-[15px] font-medium text-ink after:absolute after:inset-0 hover:underline sm:text-sm">{d.title}</Link>
                    {d.question !== d.title ? <p className="mt-0.5 line-clamp-2 text-sm text-muted">{d.question}</p> : null}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <Badge tone={s.tone}>{s.label}</Badge>
                      {d.options.length ? <span>{d.options.length} options</span> : null}
                      {d.status === "in_review" || opinions > 0 ? <span>{opinions ? `${opinions} committee view${opinions === 1 ? "" : "s"}` : "Awaiting the committee"}</span> : null}
                      {d.status === "approved" && d.chosen_option !== null ? <span className="font-medium text-success">Chose: {d.options[d.chosen_option]?.label}</span> : null}
                      {businessName(d.business_id) ? <span>{businessName(d.business_id)}</span> : null}
                      {d.deadline ? <span>Decide by {formatDate(d.deadline)}</span> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

    </div>
  );
}
