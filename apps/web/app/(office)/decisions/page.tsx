import Link from "next/link";
import { Gavel } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { DECISION_STATUSES, type DecisionOption, type DecisionStatus } from "@/lib/decisions";
import { formatDate } from "@/lib/utils";
import { createDecision } from "./actions";

export const metadata = { title: "Decision Room" };

type Row = {
  id: string; title: string; question: string; status: DecisionStatus; business_id: string | null; deadline: string | null;
  options: DecisionOption[]; chosen_option: number | null; updated_at: string; committee_opinions: Array<{ count: number }>;
};

const TABS = [
  ["open", "Open", ["in_review", "deferred"]],
  ["drafts", "Drafts", ["draft"]],
  ["decided", "Decided", ["approved", "rejected", "withdrawn"]],
] as const;

export default async function DecisionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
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
  const businessName = (id: string | null) => office.businesses.find((b) => b.id === id)?.name ?? null;

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">AI Executive Committee</p>
        <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Decision Room</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Put a decision and its options to the committee. Each seat (finance, legal and risk, operations, strategy, people,
          communications and the Chief of Staff) gives its view. The committee advises only: nothing is approved until you approve it.
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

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
            <EmptyState title={tab[0] === "open" ? "No decisions open" : tab[0] === "drafts" ? "No drafts" : "Nothing decided yet"}>
              {tab[0] === "open" ? "Raise one below and send it to the committee." : null}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((d) => {
                const opinions = d.committee_opinions[0]?.count ?? 0;
                const s = DECISION_STATUSES[d.status];
                return (
                  <li key={d.id} className="relative py-3.5">
                    <Link href={`/decisions/${d.id}`} className="text-[15px] font-medium text-ink after:absolute after:inset-0 hover:underline sm:text-sm">{d.title}</Link>
                    <p className="mt-0.5 line-clamp-2 text-sm text-muted">{d.question}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <Badge tone={s.tone}>{s.label}</Badge>
                      <span>{d.options.length} options</span>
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

      <Card id="new">
        <CardHeader title="Raise a decision" description="Write the question and the options, one per line. Add detail after a colon." />
        <CardBody>
          <form action={createDecision} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Title" htmlFor="title"><Input id="title" name="title" required maxLength={200} placeholder="New Nairobi office lease" /></Field></div>
            <div className="sm:col-span-2"><Field label="The question" htmlFor="question"><Textarea id="question" name="question" required maxLength={1000} placeholder="Should Devicera take the Westlands office from March?" /></Field></div>
            <div className="sm:col-span-2">
              <Field label="Options" htmlFor="options" hint="Between two and six, one per line.">
                <Textarea id="options" name="options" required className="min-h-28" placeholder={"Sign the lease: five years at KES 400,000 a month\nKeep looking until June\nStay in the current office"} />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Background" htmlFor="background" hint="Facts, figures and constraints the committee should weigh.">
                <Textarea id="background" name="background" maxLength={8000} className="min-h-28" />
              </Field>
            </div>
            <Field label="Business" htmlFor="business_id">
              <Select id="business_id" name="business_id" defaultValue={office.selectedBusiness?.id ?? ""}>
                <option value="">The whole group</option>
                {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="Decide by" htmlFor="deadline"><Input id="deadline" name="deadline" type="date" /></Field>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="submit" name="submit" value="review"><Gavel size={16} /> Send to the committee</Button>
              <Button type="submit" name="submit" value="draft" variant="outline">Save as draft</Button>
            </div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
