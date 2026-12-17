import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, FileText, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireFeature, requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { DECISION_STATUSES, nextReview, SEATS, STANCES, optionsToText, tally, type DecisionOption, type DecisionStatus, type Seat, type Stance } from "@/lib/decisions";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { ACCEPT, formatBytes } from "@/lib/knowledge";
import { addDecisionFiles, setDecisionStatus, updateDecision } from "../actions";

export const metadata = { title: "Decision" };

type Decision = {
  id: string; title: string; question: string; background: string | null; options: DecisionOption[]; status: DecisionStatus;
  business_id: string | null; deadline: string | null; raised_by: string; review_requested_at: string | null; chosen_option: number | null;
  decision_note: string | null; decided_by: string | null; decided_at: string | null; created_at: string;
};
type FileRow = { id: string; name: string; mime: string; size_bytes: number; storage_path: string };
type Opinion = {
  id: string; seat: Seat; stance: Stance; recommended_option: number | null; summary: string; reasoning: string | null;
  risks: string[]; questions: string[]; created_at: string;
};

export default async function DecisionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const office = await requireOffice();
  requireFeature(office, "committee");
  const tz = office.profile.timezone;
  const [{ data: d }, { data: opinionRows }, people, { data: fileRows }] = await Promise.all([
    office.supabase.from("decisions").select("*").eq("id", id).maybeSingle<Decision>(),
    office.supabase.from("committee_opinions").select("id, seat, stance, recommended_option, summary, reasoning, risks, questions, created_at")
      .eq("decision_id", id).order("created_at", { ascending: false }).returns<Opinion[]>(),
    listPeople(office),
    office.supabase.from("decision_files").select("id, name, mime, size_bytes, storage_path").eq("decision_id", id).order("created_at").returns<FileRow[]>(),
  ]);
  if (!d) notFound();
  const files = fileRows ?? [];
  const signed = files.length
    ? (await office.supabase.storage.from("decision-files").createSignedUrls(files.map((f) => f.storage_path), 3600)).data ?? []
    : [];
  const urlFor = (path: string) => signed.find((x) => x.path === path)?.signedUrl ?? null;
  const reviewAt = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" }).format(nextReview());

  // The latest view from each seat counts; earlier rounds stay visible below.
  const all = opinionRows ?? [];
  const latest = Object.values(all.reduce<Record<string, Opinion>>((acc, o) => (acc[o.seat] ? acc : { ...acc, [o.seat]: o }), {}));
  const earlier = all.filter((o) => !latest.includes(o));
  const t = tally(latest, d.options.length);
  const status = DECISION_STATUSES[d.status];
  const isRaiser = d.raised_by === office.membership.id;
  const canApprove = office.can("decisions.approve");
  const open = d.status === "in_review" || d.status === "deferred";
  const canEdit = (isRaiser || canApprove) && (d.status === "draft" || open);
  const closed = d.status === "approved" || d.status === "rejected" || d.status === "withdrawn" || d.status === "noted";
  const raisedBy = people.find((p) => p.membershipId === d.raised_by)?.name ?? "Someone";
  const business = office.businesses.find((b) => b.id === d.business_id)?.name;
  const statusForm = (value: string, label: string, variant: "primary" | "outline" | "ghost" | "danger" | "accent" = "outline") => (
    <form action={setDecisionStatus}>
      <input type="hidden" name="id" value={d.id} />
      <input type="hidden" name="status" value={value} />
      <Button type="submit" variant={variant}>{label}</Button>
    </form>
  );

  return (
    <div className="space-y-6">
      <div>
        <Link href="/decisions" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> Decision Room</Link>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge tone={status.tone}>{status.label}</Badge>
          {business ? <Badge>{business}</Badge> : null}
          {d.deadline ? <span className="text-xs text-muted">Decide by {formatDate(d.deadline)}</span> : null}
        </div>
        <h1 className="mt-2 text-3xl font-semibold text-navy-900">{d.title}</h1>
        <p className="mt-1 text-xs text-muted">Raised by {raisedBy} on {formatDate(d.created_at, tz)}</p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardBody className="space-y-4">
          {d.question.length > 160 || d.question.includes("\n")
            ? <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-ink">{d.question}</p>
            : <p className="font-display text-2xl leading-snug text-navy-900">{d.question}</p>}
          {files.length ? (
            <ul className="grid gap-2 sm:grid-cols-2">
              {files.map((f) => {
                const url = urlFor(f.storage_path);
                return (
                  <li key={f.id} className="overflow-hidden rounded-lg border border-line">
                    {f.mime.startsWith("image/") && url ? (
                      <a href={url} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element -- signed private URL */}
                        <img src={url} alt={f.name} className="max-h-64 w-full object-contain bg-ivory-100" />
                      </a>
                    ) : null}
                    <div className="flex items-center gap-2 px-3 py-2 text-sm">
                      <FileText size={14} className="shrink-0 text-muted" />
                      {url ? <a href={url} target="_blank" rel="noreferrer" className="truncate underline">{f.name}</a> : <span className="truncate">{f.name}</span>}
                      <span className="ml-auto shrink-0 text-xs text-muted">{formatBytes(f.size_bytes)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {d.options.length === 0 && (open || d.status === "draft") ? (
            <p className="rounded-lg bg-ivory-100 px-3 py-2 text-sm text-muted">The committee will suggest the options when it reviews this.</p>
          ) : null}
          <ol className="space-y-2">
            {d.options.map((o, i) => {
              const chosen = d.status === "approved" && d.chosen_option === i;
              return (
                <li key={i} className={cn("flex items-start gap-3 rounded-lg border px-3 py-2.5", chosen ? "border-success bg-green-50" : t.leading === i && open ? "border-gold-500 bg-gold-100/40" : "border-line")}>
                  <span className="mt-0.5 font-display text-lg font-semibold text-gold-600">{String.fromCharCode(65 + i)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink">{o.label} {chosen ? <Check size={14} className="inline text-success" /> : null}</p>
                    {o.detail ? <p className="text-sm text-muted">{o.detail}</p> : null}
                  </div>
                  {latest.length ? <span className="shrink-0 text-xs text-muted">{t.votes[i]} of {latest.length}</span> : null}
                </li>
              );
            })}
          </ol>
          {d.background ? <div><h2 className="text-xs font-medium uppercase tracking-wide text-muted">Background</h2><p className="mt-1 whitespace-pre-wrap text-sm text-ink">{d.background}</p></div> : null}
        </CardBody>
      </Card>

      {d.status === "noted" ? (
        <Notice tone="success">
          Marked as done by {people.find((p) => p.userId === d.decided_by)?.name ?? "a person"} on {d.decided_at ? formatDateTime(d.decided_at, tz) : ""}.
          {d.decision_note ? ` "${d.decision_note}"` : ""}
        </Notice>
      ) : null}
      {d.status === "approved" || d.status === "rejected" || d.status === "deferred" ? (
        <Notice tone={d.status === "approved" ? "success" : "info"}>
          {status.label} by {people.find((p) => p.userId === d.decided_by)?.name ?? "a person"} on {d.decided_at ? formatDateTime(d.decided_at, tz) : ""}.
          {d.status === "approved" && d.chosen_option !== null ? ` Chosen: ${d.options[d.chosen_option]?.label}.` : ""}
          {d.decision_note ? ` "${d.decision_note}"` : ""}
        </Notice>
      ) : null}

      <Card>
        <CardHeader
          title="The committee's views"
          description={latest.length
            ? `${latest.length} seat${latest.length === 1 ? "" : "s"} gave a view. ${t.leading !== null ? `Most lean to option ${String.fromCharCode(65 + t.leading)}.` : "No single option leads."} This is advice; the decision is yours.`
            : d.status === "in_review" ? `The committee is looking at this. Its views arrive with the next review, around ${reviewAt} (reviews run at about 06:45, 12:45 and 17:45).` : "Send this to the committee to hear its views."}
        />
        <CardBody>
          {latest.length === 0 ? <EmptyState title="No views yet" /> : (
            <ul className="grid gap-3 lg:grid-cols-2">
              {latest.map((o) => (
                <li key={o.id} className="rounded-lg border border-line p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-display text-lg font-semibold text-navy-900">{SEATS[o.seat].name}</p>
                    <Badge tone={STANCES[o.stance].tone}>{STANCES[o.stance].label}{o.recommended_option !== null ? `: option ${String.fromCharCode(65 + o.recommended_option)}` : ""}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-ink">{o.summary}</p>
                  {o.reasoning ? <p className="mt-2 whitespace-pre-wrap text-sm text-muted">{o.reasoning}</p> : null}
                  {o.risks.length ? (
                    <div className="mt-2"><p className="text-xs font-medium uppercase tracking-wide text-danger">Risks</p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-ink">{o.risks.map((r, i) => <li key={i}>{r}</li>)}</ul></div>
                  ) : null}
                  {o.questions.length ? (
                    <div className="mt-2"><p className="text-xs font-medium uppercase tracking-wide text-warning">Open questions</p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-ink">{o.questions.map((r, i) => <li key={i}>{r}</li>)}</ul></div>
                  ) : null}
                  <p className="mt-2 text-xs text-muted">{formatDateTime(o.created_at, tz)}</p>
                </li>
              ))}
            </ul>
          )}
          {earlier.length ? <p className="mt-3 text-xs text-muted">{earlier.length} earlier view{earlier.length === 1 ? "" : "s"} from previous rounds are kept on record.</p> : null}
        </CardBody>
      </Card>

      {open && canApprove && d.options.length >= 2 ? (
        <Card className="border-gold-500">
          <CardHeader title="Ready to decide?" description={latest.length ? "Pick an option only when you are ready. If you just wanted the committee's thinking, choose Done below instead." : "The committee has not given its views yet. You can wait for them, or decide now."} />
          <CardBody>
            <form action={setDecisionStatus} className="space-y-4">
              <input type="hidden" name="id" value={d.id} />
              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm font-medium text-ink">Option</legend>
                {d.options.map((o, i) => (
                  <label key={i} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-line px-3 has-[:checked]:border-navy-900 has-[:checked]:bg-navy-50">
                    <input type="radio" name="chosen_option" value={i} defaultChecked={t.leading === i} className="size-4 accent-navy-900" />
                    <span className="text-sm"><span className="font-semibold text-gold-600">{String.fromCharCode(65 + i)}</span> {o.label}</span>
                  </label>
                ))}
              </fieldset>
              <Field label="Note for the record" htmlFor="decision_note"><Textarea id="decision_note" name="decision_note" maxLength={4000} placeholder="Conditions, reasons or next steps" /></Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" name="status" value="approved">Decide: approve this option</Button>
                <Button type="submit" name="status" value="deferred" variant="outline">Defer</Button>
                <Button type="submit" name="status" value="rejected" variant="ghost">Reject all</Button>
              </div>
            </form>
          </CardBody>
        </Card>
      ) : null}

      {isRaiser || canApprove ? (
        <div className="flex flex-wrap gap-2">
          {d.status === "draft" ? statusForm("in_review", "Send to the committee", "primary") : null}
          {d.status === "deferred" ? statusForm("in_review", "Ask the committee again") : null}
          {d.status === "in_review" ? statusForm("draft", "Back to draft") : null}
          {open ? statusForm("noted", "Done, I have what I need", latest.length ? "primary" : "outline") : null}
          {closed ? statusForm("in_review", "Ask the committee again", "primary") : null}
          {d.status === "draft" || open ? statusForm("withdrawn", "Withdraw", "ghost") : null}
        </div>
      ) : null}

      {isRaiser && (open || d.status === "draft") ? (
        <form action={addDecisionFiles} className="flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] border border-line bg-white px-5 py-4">
          <input type="hidden" name="id" value={d.id} />
          <Paperclip size={16} className="text-muted" />
          <label htmlFor="more-files" className="text-sm font-medium text-ink">Add a photo or file</label>
          <input id="more-files" name="files" type="file" multiple accept={`${ACCEPT},image/*`} className="text-sm" />
          <Button type="submit" variant="outline" size="sm">Add</Button>
        </form>
      ) : null}

      {canEdit ? (
        <details className="rounded-[var(--radius-card)] border border-line bg-white">
          <summary className="cursor-pointer px-5 py-4 text-sm font-medium text-ink">Edit the decision</summary>
          <form action={updateDecision} className="grid gap-4 border-t border-line px-5 py-4 sm:grid-cols-2">
            <input type="hidden" name="id" value={d.id} />
            <div className="sm:col-span-2"><Field label="Title" htmlFor="title"><Input id="title" name="title" defaultValue={d.title} required maxLength={200} /></Field></div>
            <div className="sm:col-span-2"><Field label="What is on your mind" htmlFor="question"><Textarea id="question" name="question" defaultValue={d.question} required maxLength={8000} className="min-h-32" /></Field></div>
            <div className="sm:col-span-2"><Field label="Options (optional)" htmlFor="options" hint="One per line, or leave empty for the committee to suggest."><Textarea id="options" name="options" defaultValue={optionsToText(d.options)} className="min-h-28" /></Field></div>
            <div className="sm:col-span-2"><Field label="Background" htmlFor="background"><Textarea id="background" name="background" defaultValue={d.background ?? ""} maxLength={8000} className="min-h-28" /></Field></div>
            <Field label="Business" htmlFor="business_id">
              <Select id="business_id" name="business_id" defaultValue={d.business_id ?? ""}>
                <option value="">The whole group</option>
                {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="Decide by" htmlFor="deadline"><Input id="deadline" name="deadline" type="date" defaultValue={d.deadline ?? ""} /></Field>
            <div className="sm:col-span-2"><Button type="submit">Save changes</Button></div>
          </form>
        </details>
      ) : null}
    </div>
  );
}
