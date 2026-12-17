import Link from "next/link";
import { notFound } from "next/navigation";
import { todayIn } from "@doage/core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { CURRENCIES, DEAL_STAGES, labelFor } from "@/lib/portfolio";
import { formatDate, formatDateTime, formatMoney } from "@/lib/utils";
import { addDealNote, nextStepToTask, updateDeal } from "../actions";

export const metadata = { title: "Deal" };

type Deal = {
  id: string; name: string; business_id: string; stage: string; value_amount: number | null; currency: string; counterparty: string | null;
  contact_id: string | null; owner_membership_id: string | null; next_step: string | null; next_step_on: string | null;
  expected_close: string | null; lost_reason: string | null; closed_at: string | null; created_at: string;
};

export default async function DealPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const query = await searchParams;
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const { data: deal } = await office.supabase.from("deals")
    .select("id, name, business_id, stage, value_amount, currency, counterparty, contact_id, owner_membership_id, next_step, next_step_on, expected_close, lost_reason, closed_at, created_at")
    .eq("id", id).maybeSingle<Deal>();
  if (!deal) notFound();
  const [people, { data: contacts }, { data: notes }, { data: tasks }] = await Promise.all([
    listPeople(office),
    office.supabase.from("contacts").select("id, full_name, company, emails, phone, role_title").eq("business_id", deal.business_id).order("full_name")
      .returns<{ id: string; full_name: string; company: string | null; emails: string[]; phone: string | null; role_title: string | null }[]>(),
    office.supabase.from("deal_notes").select("id, body, created_by, created_at").eq("deal_id", id).order("created_at", { ascending: false }).limit(100)
      .returns<{ id: string; body: string; created_by: string; created_at: string }[]>(),
    office.supabase.from("action_items").select("id, title, status, due_date").eq("source_type", "deal").eq("source_id", id).order("created_at", { ascending: false })
      .returns<{ id: string; title: string; status: string; due_date: string | null }[]>(),
  ]);
  const contact = (contacts ?? []).find((c) => c.id === deal.contact_id) ?? null;
  const biz = office.businesses.find((b) => b.id === deal.business_id);
  const byUser = (uid: string) => people.find((p) => p.userId === uid)?.name ?? "Someone";
  const due = deal.next_step_on && deal.next_step_on <= todayIn(tz) && !["won", "lost"].includes(deal.stage);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/pipeline" className="text-sm text-navy-700 underline">← Sales pipeline</Link>
        <h1 className="mt-2 text-3xl sm:text-4xl font-semibold text-navy-900">{deal.name}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          <Badge tone={deal.stage === "won" ? "good" : deal.stage === "lost" ? "bad" : "gold"}>{labelFor(deal.stage)}</Badge>
          {biz?.name}{deal.value_amount ? ` · ${formatMoney(Number(deal.value_amount), deal.currency)}` : ""}
          {deal.closed_at ? ` · closed ${formatDate(deal.closed_at.slice(0, 10), tz)}` : ""}
        </p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}
      {due ? <Notice tone="info">Follow-up due: {deal.next_step} ({formatDate(deal.next_step_on, tz)})</Notice> : null}

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="Details" />
          <CardBody>
            <form action={updateDeal} className="grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="id" value={deal.id} />
              <input type="hidden" name="business_id" value={deal.business_id} />
              <div className="sm:col-span-2"><Field label="Opportunity" htmlFor="d-name"><Input id="d-name" name="name" defaultValue={deal.name} required maxLength={200} /></Field></div>
              <Field label="Stage" htmlFor="d-stage"><Select id="d-stage" name="stage" defaultValue={deal.stage}>{DEAL_STAGES.map((s) => <option key={s} value={s}>{labelFor(s)}</option>)}</Select></Field>
              <Field label="Customer or partner" htmlFor="d-cp"><Input id="d-cp" name="counterparty" defaultValue={deal.counterparty ?? ""} maxLength={200} /></Field>
              <Field label="Contact" htmlFor="d-contact">
                <Select id="d-contact" name="contact_id" defaultValue={deal.contact_id ?? ""}>
                  <option value="">None</option>
                  {(contacts ?? []).map((c) => <option key={c.id} value={c.id}>{c.full_name}{c.company ? ` (${c.company})` : ""}</option>)}
                </Select>
              </Field>
              <Field label="Owner" htmlFor="d-owner">
                <Select id="d-owner" name="owner_membership_id" defaultValue={deal.owner_membership_id ?? ""}>
                  <option value="">Nobody yet</option>
                  {people.filter((p) => p.status === "active").map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}</option>)}
                </Select>
              </Field>
              <Field label="Value" htmlFor="d-val"><Input id="d-val" name="value_amount" inputMode="decimal" defaultValue={deal.value_amount ?? ""} /></Field>
              <Field label="Currency" htmlFor="d-cur"><Select id="d-cur" name="currency" defaultValue={deal.currency}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
              <Field label="Expected close" htmlFor="d-close"><Input id="d-close" name="expected_close" type="date" defaultValue={deal.expected_close ?? ""} /></Field>
              <Field label="Follow up on" htmlFor="d-on"><Input id="d-on" name="next_step_on" type="date" defaultValue={deal.next_step_on ?? ""} /></Field>
              <div className="sm:col-span-2"><Field label="Next step" htmlFor="d-next"><Input id="d-next" name="next_step" defaultValue={deal.next_step ?? ""} maxLength={500} /></Field></div>
              <div className="sm:col-span-2"><Field label="Why it was lost" htmlFor="d-lost" hint="Only kept when the stage is Lost."><Input id="d-lost" name="lost_reason" defaultValue={deal.lost_reason ?? ""} maxLength={500} /></Field></div>
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <Button type="submit">Save</Button>
                {deal.next_step && !["won", "lost"].includes(deal.stage) ? (
                  <Button type="submit" formAction={nextStepToTask} variant="outline">Add next step to Tasks</Button>
                ) : null}
              </div>
            </form>
          </CardBody>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Contact" />
            <CardBody className="text-sm">
              {contact ? (
                <div className="space-y-1">
                  <p className="font-medium text-navy-800">{contact.full_name}{contact.role_title ? <span className="font-normal text-muted"> · {contact.role_title}</span> : null}</p>
                  {contact.company ? <p className="text-muted">{contact.company}</p> : null}
                  {contact.emails.map((e) => <p key={e}><a className="underline" href={`mailto:${e}`}>{e}</a></p>)}
                  {contact.phone ? <p><a className="underline" href={`tel:${contact.phone}`}>{contact.phone}</a></p> : null}
                </div>
              ) : <p className="text-muted">No contact linked. Choose one under Details.</p>}
            </CardBody>
          </Card>
          {tasks?.length ? (
            <Card>
              <CardHeader title="Tasks from this deal" />
              <CardBody>
                <ul className="space-y-1 text-sm">
                  {tasks.map((t) => <li key={t.id}><Link className="underline" href={`/tasks/${t.id}`}>{t.title}</Link> <span className="text-muted">· {labelFor(t.status)}{t.due_date ? ` · due ${formatDate(t.due_date, tz)}` : ""}</span></li>)}
                </ul>
              </CardBody>
            </Card>
          ) : null}
          <Card>
            <CardHeader title="Notes" description="Calls, meetings and what was agreed." />
            <CardBody className="space-y-4">
              <form action={addDealNote} className="space-y-2">
                <input type="hidden" name="id" value={deal.id} />
                <Textarea name="body" rows={3} maxLength={4000} required placeholder="e.g. Called Achieng. She wants a 5-shop pilot first." />
                <Button type="submit" size="sm">Add note</Button>
              </form>
              {notes?.length ? (
                <ul className="space-y-3">
                  {notes.map((n) => (
                    <li key={n.id} className="text-sm">
                      <p className="whitespace-pre-wrap text-ink">{n.body}</p>
                      <p className="text-xs text-muted">{byUser(n.created_by)} · {formatDateTime(n.created_at, tz)}</p>
                    </li>
                  ))}
                </ul>
              ) : <EmptyState title="No notes yet" />}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}
