import Link from "next/link";
import { notFound } from "next/navigation";
import { MATTER_STATUSES, MATTER_STATUS_LABELS, type MatterStatus } from "@doage/core";
import { COMMITMENT_COLUMNS, CommitmentList, type CommitmentRow } from "@/components/office/commitment-list";
import { MATTER_COLUMNS, MatterStatusBadge, type MatterRow } from "@/components/office/matter-list";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { formatDateTime } from "@/lib/utils";
import { todayIn } from "@doage/core";
import { addMatterNote, setMatterStatus, setMatterTriage, updateMatter } from "../actions";
import { addCommitment, addPriority, setCommitmentStatus } from "../../office/actions";

export const metadata = { title: "Matter" };

type Event = { id: string; type: string; from_status: MatterStatus | null; to_status: MatterStatus | null; actor_id: string | null; note: string | null; created_at: string };
type Insight = { developments?: string[]; open_questions?: string[]; commitments?: string[]; next_steps?: string[] };
const INSIGHT_LABELS: Array<[keyof Insight, string]> = [
  ["open_questions", "Questions for you"],
  ["commitments", "Commitments"],
  ["developments", "Key developments"],
  ["next_steps", "Recommended next steps"],
];
type Message = { id: string; from_name: string | null; from_address: string | null; subject: string | null; sent_at: string | null; body_text: string | null };

export default async function MatterPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const office = await requireOffice();
  const { data: matter } = await office.supabase
    .from("matters")
    .select(`${MATTER_COLUMNS}, owner_membership_id, account_id, insight, suggested_reply, reviewed_at`)
    .eq("id", id)
    .eq("org_id", office.org.id)
    .maybeSingle<MatterRow & { owner_membership_id: string | null; account_id: string | null; insight: Insight | null; suggested_reply: string | null; reviewed_at: string | null }>();
  if (!matter) notFound();

  const [{ data: events }, people, { data: message }, { data: commitmentRows }] = await Promise.all([
    office.supabase.from("matter_events").select("id, type, from_status, to_status, actor_id, note, created_at").eq("matter_id", id).order("created_at", { ascending: false }).limit(100).returns<Event[]>(),
    listPeople(office),
    matter.last_message_id
      ? office.supabase.from("mail_messages").select("id, from_name, from_address, subject, sent_at, body_text").eq("id", matter.last_message_id).maybeSingle<Message>()
      : Promise.resolve({ data: null as Message | null }),
    office.supabase.from("commitments").select(COMMITMENT_COLUMNS).eq("matter_id", id).order("created_at").returns<CommitmentRow[]>(),
  ]);
  const tz = office.profile.timezone;
  const nameOfUser = (userId: string | null) => (userId ? people.find((p) => p.userId === userId)?.name ?? "Someone" : "The system");
  const back = `/matters/${id}`;
  const active = people.filter((p) => p.status === "active");

  return (
    <div className="space-y-6">
      <div>
        <Link href="/matters" className="text-xs text-navy-900 underline">All pending matters</Link>
        <h1 className="mt-2 text-3xl font-semibold text-navy-900">{matter.title}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
          <MatterStatusBadge status={matter.status} />
          {matter.counterpart_name || matter.counterpart_address ? <span>With {matter.counterpart_name ?? matter.counterpart_address}</span> : null}
          <span>Last activity {formatDateTime(matter.last_activity_at, tz)}</span>
        </div>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {matter.summary || matter.reason ? (
            <Card>
              <CardHeader
                title="What it is about"
                description={
                  matter.reviewed_at
                    ? `Reviewed by the Executive Assistant ${formatDateTime(matter.reviewed_at, tz)}. Based only on the emails shown here; check them before acting.`
                    : matter.detected_by === "rules" ? "Opened by rules from the latest email. The Executive Assistant has not reviewed it yet." : undefined
                }
              />
              <CardBody className="space-y-3 text-sm">
                {matter.reason ? <p className="text-muted">{matter.detected_by === "rules" ? `Flagged because it ${matter.reason.toLowerCase()}.` : matter.reason}</p> : null}
                {matter.summary ? <p className="whitespace-pre-line">{matter.summary}</p> : null}
                {INSIGHT_LABELS.filter(([k]) => (matter.insight?.[k]?.length ?? 0) > 0).map(([k, label]) => (
                  <div key={k}>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">{matter.insight?.[k]?.map((item, i) => <li key={i}>{item}</li>)}</ul>
                  </div>
                ))}
              </CardBody>
            </Card>
          ) : null}

          {matter.suggested_reply ? (
            <Card>
              <CardHeader title="Suggested reply" description="A draft from your Executive Assistant. Nothing is sent from here: copy it into your mail app, edit it and send it yourself." />
              <CardBody>
                <Textarea readOnly defaultValue={matter.suggested_reply} className="min-h-40" aria-label="Suggested reply" />
              </CardBody>
            </Card>
          ) : null}

          {message ? (
            <Card>
              <CardHeader
                title={message.subject ?? "(no subject)"}
                description={`From ${message.from_name ? `${message.from_name} <${message.from_address}>` : message.from_address ?? "unknown"}${message.sent_at ? `, ${formatDateTime(message.sent_at, tz)}` : ""}`}
                action={<Link href={`/mail/${message.id}`} className="text-xs text-navy-900 underline">Open email</Link>}
              />
              <CardBody>
                <pre className="max-h-96 overflow-auto whitespace-pre-wrap font-sans text-sm text-ink">{(message.body_text ?? "").slice(0, 6000)}</pre>
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Commitments" description="Promises in this matter, yours and theirs. They also appear in My office." />
            <CardBody className="space-y-4">
              <CommitmentList
                items={commitmentRows ?? []}
                today={todayIn(tz)}
                back={back}
                onStatus={setCommitmentStatus}
                businessName={() => null}
                showMatterLink={false}
                empty="No commitments recorded"
              />
              <form action={addCommitment} className="grid gap-2 sm:grid-cols-[130px_1fr_150px_auto] sm:items-end">
                <input type="hidden" name="back" value={back} />
                <input type="hidden" name="matter_id" value={id} />
                <input type="hidden" name="counterpart" value={matter.counterpart_name ?? matter.counterpart_address ?? ""} />
                <Select name="direction" defaultValue="mine" aria-label="Who promised">
                  <option value="mine">I promised</option>
                  <option value="theirs">They promised</option>
                </Select>
                <Input name="description" placeholder="What was promised" required minLength={2} maxLength={500} aria-label="Promise" />
                <Input name="due_date" type="date" aria-label="Due" />
                <Button type="submit" variant="outline">Record</Button>
              </form>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="History and notes" />
            <CardBody>
              <form action={addMatterNote} className="mb-4 flex gap-2">
                <input type="hidden" name="id" value={id} />
                <label htmlFor="note" className="sr-only">Note</label>
                <Input id="note" name="note" placeholder="Add a note, such as what you agreed on a call" maxLength={4000} required />
                <Button type="submit" variant="outline">Add</Button>
              </form>
              <ul className="space-y-3 text-sm">
                {(events ?? []).map((e) => (
                  <li key={e.id} className="border-l-2 border-line pl-3">
                    <p className="text-xs text-muted">{formatDateTime(e.created_at, tz)} · {nameOfUser(e.actor_id)}</p>
                    <p>
                      {e.type === "opened" ? `Opened as ${MATTER_STATUS_LABELS[e.to_status ?? "new"]}${e.note ? `: ${e.note.toLowerCase()}` : ""}` : null}
                      {e.type === "status" ? `${MATTER_STATUS_LABELS[e.from_status ?? "new"]} → ${MATTER_STATUS_LABELS[e.to_status ?? "new"]}` : null}
                      {e.type === "activity" || e.type === "note" ? e.note : null}
                      {e.type === "edited" ? "Edited the details" : null}
                    </p>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Make it a priority" />
            <CardBody>
              <form action={addPriority} className="flex gap-2">
                <input type="hidden" name="back" value={back} />
                <input type="hidden" name="matter_id" value={id} />
                <input type="hidden" name="title" value={matter.title.slice(0, 300)} />
                <Select name="horizon" defaultValue="today" aria-label="When">
                  <option value="today">Today</option>
                  <option value="week">This week</option>
                  <option value="quarter">This quarter</option>
                </Select>
                <Button type="submit" variant="outline">Add</Button>
              </form>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Status" />
            <CardBody>
              <form action={setMatterStatus} className="space-y-3">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="back" value={back} />
                <Field label="Status" htmlFor="status">
                  <Select id="status" name="status" defaultValue={matter.status}>
                    {MATTER_STATUSES.map((s) => <option key={s} value={s}>{MATTER_STATUS_LABELS[s]}</option>)}
                  </Select>
                </Field>
                <Field label="Delegate to" htmlFor="delegate" hint="Needed only when the status is Delegated.">
                  <Select id="delegate" name="delegate" defaultValue={matter.delegated_to_membership_id ?? ""}>
                    <option value="">Nobody</option>
                    {active.map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}</option>)}
                  </Select>
                </Field>
                <Button type="submit">Update status</Button>
              </form>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Does it need you?" description="Your choice here is kept and will not be changed automatically." />
            <CardBody>
              <form action={setMatterTriage} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={id} />
                <Select name="triage" defaultValue={matter.triage ?? "needs_reply"} aria-label="Does it need you?">
                  <option value="needs_reply">Needs my reply</option>
                  <option value="fyi">For information</option>
                  <option value="noise">No reply needed (filter out)</option>
                </Select>
                <Button type="submit" variant="outline">Save</Button>
              </form>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Details" />
            <CardBody>
              <form action={updateMatter} className="space-y-3">
                <input type="hidden" name="id" value={id} />
                <Field label="Title" htmlFor="title"><Input id="title" name="title" defaultValue={matter.title} required maxLength={300} /></Field>
                <Field label="Due date" htmlFor="due_date" hint="Matters past this date become Overdue each morning.">
                  <Input id="due_date" name="due_date" type="date" defaultValue={matter.due_date ?? ""} />
                </Field>
                <Field label="Business" htmlFor="business_id">
                  <Select id="business_id" name="business_id" defaultValue={matter.business_id ?? ""}>
                    <option value="">None</option>
                    {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </Select>
                </Field>
                <Field label="Owner" htmlFor="owner_membership_id">
                  <Select id="owner_membership_id" name="owner_membership_id" defaultValue={matter.owner_membership_id ?? ""}>
                    <option value="">Nobody</option>
                    {active.map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}</option>)}
                  </Select>
                </Field>
                <Button type="submit" variant="outline">Save details</Button>
              </form>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
