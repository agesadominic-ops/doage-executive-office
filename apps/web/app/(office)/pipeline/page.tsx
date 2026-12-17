import Link from "next/link";
import { todayIn } from "@doage/core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { CURRENCIES, labelFor } from "@/lib/portfolio";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import { addDeal, moveDeal } from "./actions";

export const metadata = { title: "Sales pipeline" };

type Deal = {
  id: string; name: string; business_id: string; stage: string; value_amount: number | null; currency: string;
  counterparty: string | null; contact_id: string | null; owner_membership_id: string | null;
  next_step: string | null; next_step_on: string | null; expected_close: string | null; closed_at: string | null;
};
type Contact = { id: string; full_name: string; company: string | null; business_id: string; emails: string[]; phone: string | null; role_title: string | null };

const OPEN_STAGES = ["lead", "qualified", "proposal", "negotiation"] as const;
const NEXT_STAGE: Record<string, string> = { lead: "qualified", qualified: "proposal", proposal: "negotiation", negotiation: "won" };
const nextStage = (stage: string) => NEXT_STAGE[stage] ?? "won";

function totals(deals: Deal[]) {
  const by = new Map<string, number>();
  for (const d of deals) if (d.value_amount) by.set(d.currency, (by.get(d.currency) ?? 0) + Number(d.value_amount));
  return [...by].map(([c, v]) => formatMoney(v, c)).join(" + ") || "No value yet";
}

export default async function PipelinePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const today = todayIn(tz);
  const view = query.view === "contacts" ? "contacts" : "board";
  const business = office.businesses.find((b) => b.id === query.b) ?? null;
  const mineOnly = query.mine === "1";

  let dealQuery = office.supabase.from("deals")
    .select("id, name, business_id, stage, value_amount, currency, counterparty, contact_id, owner_membership_id, next_step, next_step_on, expected_close, closed_at")
    .eq("org_id", office.org.id).order("next_step_on", { ascending: true, nullsFirst: false }).limit(1000);
  let contactQuery = office.supabase.from("contacts").select("id, full_name, company, business_id, emails, phone, role_title").eq("org_id", office.org.id).order("full_name").limit(2000);
  if (business) { dealQuery = dealQuery.eq("business_id", business.id); contactQuery = contactQuery.eq("business_id", business.id); }
  const [people, { data: dealRows }, { data: contactRows }] = await Promise.all([listPeople(office), dealQuery.returns<Deal[]>(), contactQuery.returns<Contact[]>()]);
  let deals = dealRows ?? [];
  if (mineOnly) deals = deals.filter((d) => d.owner_membership_id === office.membership.id);
  const contacts = contactRows ?? [];
  const search = (query.q ?? "").toLowerCase();
  const shownContacts = search ? contacts.filter((c) => `${c.full_name} ${c.company ?? ""} ${c.emails.join(" ")}`.toLowerCase().includes(search)) : contacts;

  const open = deals.filter((d) => OPEN_STAGES.includes(d.stage as (typeof OPEN_STAGES)[number]));
  const month = today.slice(0, 7);
  const wonMonth = deals.filter((d) => d.stage === "won" && d.closed_at?.slice(0, 7) === month);
  const lostMonth = deals.filter((d) => d.stage === "lost" && d.closed_at?.slice(0, 7) === month);
  const followups = open.filter((d) => d.next_step_on && d.next_step_on <= today);
  const contactName = (id: string | null) => contacts.find((c) => c.id === id)?.full_name ?? null;
  const owner = (id: string | null) => people.find((p) => p.membershipId === id)?.name ?? null;
  const bizName = (id: string) => office.businesses.find((b) => b.id === id)?.name ?? "";
  const href = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { view: view === "contacts" ? "contacts" : undefined, b: business?.id, mine: mineOnly ? "1" : undefined, ...extra };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/pipeline${s ? `?${s}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Business</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Sales pipeline</h1>
          <p className="mt-1 text-sm text-muted">Every client and deal across your businesses, with the next step and when to follow up.</p>
        </div>
        <div className="flex gap-4">
          <a href="/export/deals" download className="text-sm font-medium text-navy-700 underline">Download Excel</a>
          <a href="#add" className="text-sm font-medium text-navy-700 underline">Add a deal</a>
        </div>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Open pipeline", value: totals(open), small: true },
          { label: "Open deals", value: String(open.length) },
          { label: "Won this month", value: wonMonth.length ? `${wonMonth.length} · ${totals(wonMonth)}` : "0", small: wonMonth.length > 0 },
          { label: "Follow-ups due", value: String(followups.length), warn: followups.length > 0 },
        ].map((s) => (
          <Card key={s.label} className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted">{s.label}</p>
            <p className={cn("mt-1 font-display font-semibold leading-tight", s.small ? "text-xl" : "text-4xl sm:text-3xl", s.warn ? "text-warning" : "text-navy-900")}>{s.value}</p>
          </Card>
        ))}
      </div>

      <nav className="flex flex-wrap items-center gap-2 text-sm" aria-label="Pipeline filters">
        {[["board", "Deals"], ["contacts", `Contacts (${contacts.length})`]].map(([k, l]) => (
          <Link key={k} href={href({ view: k === "contacts" ? "contacts" : undefined })} aria-current={view === k ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1", view === k ? "border-navy-900 bg-navy-900 text-ivory-50" : "border-line")}>{l}</Link>
        ))}
        <span className="mx-1 h-5 w-px bg-line" />
        <Link href={href({ b: undefined })} className={cn("rounded-full border px-3 py-1", !business ? "border-gold-500 bg-gold-100" : "border-line")}>All businesses</Link>
        {office.businesses.map((b) => (
          <Link key={b.id} href={href({ b: b.id })} className={cn("rounded-full border px-3 py-1", business?.id === b.id ? "border-gold-500 bg-gold-100" : "border-line")}>{b.name}</Link>
        ))}
        {view === "board" ? (
          <Link href={href({ mine: mineOnly ? undefined : "1" })} className={cn("rounded-full border px-3 py-1", mineOnly ? "border-gold-500 bg-gold-100" : "border-line")}>Only mine</Link>
        ) : null}
      </nav>

      {view === "contacts" ? (
        <Card>
          <CardHeader title="Contacts" description="Add or edit contacts on each business's page." />
          <CardBody>
            <form className="mb-3 flex gap-2" action="/pipeline">
              <input type="hidden" name="view" value="contacts" />
              {business ? <input type="hidden" name="b" value={business.id} /> : null}
              <Input name="q" defaultValue={query.q ?? ""} placeholder="Search name, company or email" className="max-w-sm" />
              <Button type="submit" variant="outline" size="sm">Search</Button>
            </form>
            {shownContacts.length ? (
              <ul className="divide-y divide-line/60 text-sm">
                {shownContacts.map((c) => {
                  const theirDeals = deals.filter((d) => d.contact_id === c.id);
                  return (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <p className="font-medium text-navy-800">{c.full_name}{c.role_title ? <span className="font-normal text-muted"> · {c.role_title}</span> : null}</p>
                        <p className="text-xs text-muted">
                          {[c.company, bizName(c.business_id)].filter(Boolean).join(" · ")}
                          {c.emails[0] ? <> · <a className="underline" href={`mailto:${c.emails[0]}`}>{c.emails[0]}</a></> : null}
                          {c.phone ? <> · <a className="underline" href={`tel:${c.phone}`}>{c.phone}</a></> : null}
                        </p>
                      </div>
                      {theirDeals.length ? <span className="flex flex-wrap gap-1">{theirDeals.map((d) => <Link key={d.id} href={`/pipeline/${d.id}`}><Badge tone={d.stage === "won" ? "good" : d.stage === "lost" ? "neutral" : "gold"}>{d.name}</Badge></Link>)}</span> : null}
                    </li>
                  );
                })}
              </ul>
            ) : <EmptyState title={search ? "Nobody matches" : "No contacts yet"}>Contacts are added with a deal or on a business page.</EmptyState>}
          </CardBody>
        </Card>
      ) : (
        <div className="-mx-4 overflow-x-auto px-4 pb-2 lg:mx-0 lg:px-0">
          <div className="grid min-w-[880px] grid-cols-4 gap-3">
            {OPEN_STAGES.map((stage) => {
              const col = open.filter((d) => d.stage === stage);
              return (
                <section key={stage} className="rounded-card bg-white/70 p-3 ring-1 ring-line/70">
                  <header className="mb-2 flex items-baseline justify-between">
                    <h2 className="text-sm font-semibold text-navy-900">{labelFor(stage)} <span className="font-normal text-muted">({col.length})</span></h2>
                    <span className="text-xs text-muted">{col.length ? totals(col) : ""}</span>
                  </header>
                  <ul className="space-y-2">
                    {col.map((d) => {
                      const due = d.next_step_on && d.next_step_on <= today;
                      return (
                        <li key={d.id} className="rounded-xl border border-line bg-white p-3 shadow-sm">
                          <Link href={`/pipeline/${d.id}`} className="font-medium text-navy-800 hover:underline">{d.name}</Link>
                          <p className="text-xs text-muted">{[contactName(d.contact_id) ?? d.counterparty, business ? null : bizName(d.business_id)].filter(Boolean).join(" · ")}</p>
                          {d.value_amount ? <p className="mt-1 text-sm font-semibold text-navy-900">{formatMoney(Number(d.value_amount), d.currency)}</p> : null}
                          {d.next_step ? (
                            <p className={cn("mt-1 text-xs", due ? "font-medium text-danger" : "text-muted")}>
                              Next: {d.next_step}{d.next_step_on ? ` · ${formatDate(d.next_step_on, tz)}` : ""}
                            </p>
                          ) : null}
                          <div className="mt-2 flex items-center justify-between gap-2">
                            <span className="text-[11px] text-muted">{owner(d.owner_membership_id) ?? ""}</span>
                            <form action={moveDeal}>
                              <input type="hidden" name="id" value={d.id} />
                              <input type="hidden" name="stage" value={nextStage(stage)} />
                              <button type="submit" className="rounded-lg px-2 py-1 text-xs font-medium text-navy-700 hover:bg-navy-50">{nextStage(stage) === "won" ? "Mark won" : `To ${labelFor(nextStage(stage)).toLowerCase()}`} →</button>
                            </form>
                          </div>
                        </li>
                      );
                    })}
                    {col.length === 0 ? <li className="py-6 text-center text-xs text-muted">Nothing here</li> : null}
                  </ul>
                </section>
              );
            })}
          </div>
          {wonMonth.length || lostMonth.length ? (
            <p className="mt-3 text-sm text-muted">This month: {wonMonth.length} won{lostMonth.length ? `, ${lostMonth.length} lost` : ""}. Closed deals stay on each deal&apos;s page.</p>
          ) : null}
        </div>
      )}

      <Card id="add">
        <CardHeader title="Add a deal" description="Pick an existing contact or type a new name, and set the next step so it shows in the owner's morning briefing." />
        <CardBody>
          <form action={addDeal} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Opportunity" htmlFor="a-name"><Input id="a-name" name="name" required minLength={2} maxLength={200} placeholder="e.g. Beem POS rollout, 40 shops" /></Field></div>
            <Field label="Business" htmlFor="a-biz">
              <Select id="a-biz" name="business_id" required defaultValue={business?.id ?? office.selectedBusiness?.id ?? office.businesses[0]?.id ?? ""}>
                {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="Customer or partner" htmlFor="a-cp"><Input id="a-cp" name="counterparty" maxLength={200} placeholder="Company name" /></Field>
            <Field label="Contact" htmlFor="a-contact">
              <Select id="a-contact" name="contact_id" defaultValue="">
                <option value="">New or none</option>
                {contacts.map((c) => <option key={c.id} value={c.id}>{c.full_name}{c.company ? ` (${c.company})` : ""} · {bizName(c.business_id)}</option>)}
              </Select>
            </Field>
            <Field label="New contact name" htmlFor="a-newc" hint="Only if they are not in the list."><Input id="a-newc" name="new_contact" maxLength={200} /></Field>
            <Field label="Value" htmlFor="a-val"><Input id="a-val" name="value_amount" inputMode="decimal" placeholder="450,000" /></Field>
            <Field label="Currency" htmlFor="a-cur"><Select id="a-cur" name="currency" defaultValue="KES">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Field>
            <Field label="Owner" htmlFor="a-owner">
              <Select id="a-owner" name="owner_membership_id" defaultValue={office.membership.id}>
                {people.filter((p) => p.status === "active").map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}</option>)}
              </Select>
            </Field>
            <Field label="Expected close" htmlFor="a-close"><Input id="a-close" name="expected_close" type="date" /></Field>
            <Field label="Next step" htmlFor="a-next"><Input id="a-next" name="next_step" maxLength={500} placeholder="e.g. Send the proposal" /></Field>
            <Field label="Follow up on" htmlFor="a-on"><Input id="a-on" name="next_step_on" type="date" /></Field>
            <div><Button type="submit">Add deal</Button></div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
