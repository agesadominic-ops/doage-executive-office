import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardBody, CardHeader, EmptyState, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { EXPENSE_CATEGORIES, LEAVE_TYPES, STATUS_LABEL, STATUS_TONE, leaveLabel } from "@/lib/requests";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import { askLeave, claimExpense, decideRequest } from "./actions";

export const metadata = { title: "Leave and expenses" };

type Request = {
  id: string; membership_id: string; business_id: string | null; kind: "leave" | "expense"; status: string;
  leave_type: string | null; starts_on: string | null; ends_on: string | null; days: number | null;
  amount: number | null; currency: string | null; spent_on: string | null; category: string | null; receipt_path: string | null;
  note: string | null; decision_note: string | null; decided_at: string | null; created_at: string;
  reminded_at: string | null; escalated_at: string | null;
};

const CURRENCIES = ["KES", "USD", "EUR", "GBP", "ZAR", "UGX", "TZS"];

export default async function RequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const manager = office.can("members.manage");
  const view = manager && (query.view === "approve" || query.view === "summary") ? query.view : "mine";
  const year = new Date().getFullYear();

  const [people, { data: rows }] = await Promise.all([
    listPeople(office),
    office.supabase.from("staff_requests")
      .select("id, membership_id, business_id, kind, status, leave_type, starts_on, ends_on, days, amount, currency, spent_on, category, receipt_path, note, decision_note, decided_at, created_at, reminded_at, escalated_at")
      .eq("org_id", office.org.id).order("created_at", { ascending: false }).limit(500).returns<Request[]>(),
  ]);
  const all = rows ?? [];
  const nameOf = (m: string) => people.find((p) => p.membershipId === m)?.name ?? "Someone";
  const bizName = (id: string | null) => (id ? office.businesses.find((b) => b.id === id)?.name ?? "" : "");
  const mine = all.filter((r) => r.membership_id === office.membership.id);
  // The super admin decides anything, their own requests included; after 3 days waiting only owners can.
  const superAdmin = office.platformAdmin;
  const topApprover = superAdmin || office.can("org.owner");
  const pending = all.filter((r) => r.status === "pending" && (superAdmin || r.membership_id !== office.membership.id))
    .sort((a, b) => Number(Boolean(b.escalated_at)) - Number(Boolean(a.escalated_at)) || a.created_at.localeCompare(b.created_at));

  const shown = view === "approve" ? pending : view === "mine" ? mine : [];
  const receipts = shown.filter((r) => r.receipt_path).map((r) => r.receipt_path as string);
  const signed = receipts.length ? (await office.supabase.storage.from("receipts").createSignedUrls(receipts, 3600)).data ?? [] : [];
  const receiptUrl = (path: string | null) => signed.find((s) => s.path === path)?.signedUrl ?? null;

  const leaveThisYear = all.filter((r) => r.kind === "leave" && r.status === "approved" && r.starts_on?.startsWith(String(year)));
  const leaveByPerson = people.filter((p) => p.status === "active").map((p) => ({
    p, days: leaveThisYear.filter((r) => r.membership_id === p.membershipId).reduce((n, r) => n + Number(r.days ?? 0), 0),
  }));
  const month = new Date().toISOString().slice(0, 7);
  const expensesMonth = all.filter((r) => r.kind === "expense" && r.status === "approved" && r.spent_on?.startsWith(month));
  const expenseTotals = new Map<string, number>();
  for (const r of expensesMonth) {
    const key = `${bizName(r.business_id) || "No business"}|${r.currency}`;
    expenseTotals.set(key, (expenseTotals.get(key) ?? 0) + Number(r.amount));
  }

  const describe = (r: Request) => r.kind === "leave"
    ? `${leaveLabel(r.leave_type)}: ${formatDate(r.starts_on, tz)} to ${formatDate(r.ends_on, tz)} (${Number(r.days)} day${Number(r.days) === 1 ? "" : "s"})`
    : `${r.category ?? "Expense"}: ${formatMoney(Number(r.amount), r.currency ?? "KES")} on ${formatDate(r.spent_on, tz)}${r.business_id ? ` · ${bizName(r.business_id)}` : ""}`;

  const tabs = [["mine", "My requests"], ...(manager ? [["approve", `To approve (${pending.length})`], ["summary", "Summary"]] : [])] as const;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Team</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Leave and expenses</h1>
          <p className="mt-1 text-sm text-muted">Ask for time off or claim an expense with a photo of the receipt. You&apos;ll be told as soon as it&apos;s decided.</p>
        </div>
        <a href="/export/requests" download className="text-sm font-medium text-navy-700 underline">Download Excel</a>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      {tabs.length > 1 ? (
        <nav className="flex flex-wrap gap-2 text-sm" aria-label="Request views">
          {tabs.map(([k, l]) => (
            <Link key={k} href={`/requests${k === "mine" ? "" : `?view=${k}`}`} aria-current={view === k ? "page" : undefined}
              className={cn("rounded-full border px-3 py-1", view === k ? "border-navy-900 bg-navy-900 text-ivory-50" : "border-line")}>{l}</Link>
          ))}
        </nav>
      ) : null}

      {view === "summary" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title={`Leave taken in ${year}`} description="Approved days per person." />
            <CardBody>
              <ul className="divide-y divide-line/60 text-sm">
                {leaveByPerson.map(({ p, days }) => (
                  <li key={p.membershipId} className="flex justify-between py-2"><span>{p.name}</span><span className="font-medium text-navy-900">{days} day{days === 1 ? "" : "s"}</span></li>
                ))}
              </ul>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Expenses approved this month" description="By business and currency." />
            <CardBody>
              {expenseTotals.size ? (
                <ul className="divide-y divide-line/60 text-sm">
                  {[...expenseTotals].map(([key, total]) => {
                    const [biz, cur] = key.split("|");
                    return <li key={key} className="flex justify-between py-2"><span>{biz}</span><span className="font-medium text-navy-900">{formatMoney(total, cur ?? "KES")}</span></li>;
                  })}
                </ul>
              ) : <EmptyState title="No approved expenses this month" />}
            </CardBody>
          </Card>
        </div>
      ) : (
        <Card>
          <CardHeader title={view === "approve" ? "Waiting for your decision" : "Your requests"} />
          <CardBody>
            {shown.length === 0 ? (
              <EmptyState title={view === "approve" ? "Nothing to approve" : "No requests yet"}>{view === "mine" ? "Use the forms below." : null}</EmptyState>
            ) : (
              <ul className="divide-y divide-line/60">
                {shown.map((r) => {
                  const url = receiptUrl(r.receipt_path);
                  return (
                    <li key={r.id} className="space-y-2 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-navy-800">{view === "approve" ? `${nameOf(r.membership_id)} · ` : ""}{describe(r)}</p>
                          <p className="text-xs text-muted">
                            Sent {formatDate(r.created_at.slice(0, 10), tz)}
                            {r.note ? ` · “${r.note}”` : ""}
                            {url ? <> · <a href={url} target="_blank" rel="noreferrer" className="text-navy-900 underline">View receipt</a></> : null}
                            {r.decision_note ? ` · Reply: “${r.decision_note}”` : ""}
                          </p>
                        </div>
                        <span className="flex flex-wrap gap-1">
                          {r.status === "pending" && r.escalated_at ? <Badge tone="bad">{topApprover && view === "approve" ? "Escalated to you" : "Escalated to the owner"}</Badge>
                            : r.status === "pending" && r.reminded_at ? <Badge tone="warn">Waiting over a day</Badge> : null}
                          <Badge tone={STATUS_TONE[r.status] ?? "neutral"}>{STATUS_LABEL[r.status] ?? r.status}</Badge>
                        </span>
                      </div>
                      {view === "approve" && r.escalated_at && !topApprover ? (
                        <p className="text-xs text-muted">This waited more than 3 days, so the owner now decides it.</p>
                      ) : view === "approve" ? (
                        <form action={decideRequest} className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="id" value={r.id} />
                          <Input name="note" placeholder="Reply (optional)" maxLength={1000} className="h-9 max-w-xs sm:h-9" />
                          <Button type="submit" name="status" value="approved" size="sm">Approve</Button>
                          <Button type="submit" name="status" value="declined" size="sm" variant="outline">Decline</Button>
                        </form>
                      ) : r.status === "pending" ? (
                        <form action={decideRequest}>
                          <input type="hidden" name="id" value={r.id} />
                          <Button type="submit" name="status" value="cancelled" size="sm" variant="ghost">Cancel request</Button>
                        </form>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>
      )}

      {view === "mine" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Ask for leave" description="Working days are counted for you, weekends left out. Change the number if needed." />
            <CardBody>
              <form action={askLeave} className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Field label="Type of leave" htmlFor="l-type">
                    <Select id="l-type" name="leave_type" defaultValue="annual">{LEAVE_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select>
                  </Field>
                </div>
                <Field label="First day" htmlFor="l-from"><Input id="l-from" name="starts_on" type="date" required /></Field>
                <Field label="Last day" htmlFor="l-to"><Input id="l-to" name="ends_on" type="date" required /></Field>
                <Field label="Days (optional)" htmlFor="l-days" hint="For half days or public holidays."><Input id="l-days" name="days" type="number" min={0.5} step={0.5} /></Field>
                <div className="sm:col-span-2"><Field label="Note" htmlFor="l-note"><Textarea id="l-note" name="note" rows={2} maxLength={2000} placeholder="e.g. Family visit; Jane covers my calls" /></Field></div>
                <div><Button type="submit">Send request</Button></div>
              </form>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Claim an expense" description="Snap the receipt with your phone camera." />
            <CardBody>
              <form action={claimExpense} className="grid gap-4 sm:grid-cols-2">
                <Field label="Amount" htmlFor="e-amount"><Input id="e-amount" name="amount" inputMode="decimal" required placeholder="2,500" /></Field>
                <Field label="Currency" htmlFor="e-cur">
                  <Select id="e-cur" name="currency" defaultValue="KES">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select>
                </Field>
                <Field label="Date spent" htmlFor="e-date"><Input id="e-date" name="spent_on" type="date" required /></Field>
                <Field label="Category" htmlFor="e-cat">
                  <Select id="e-cat" name="category" defaultValue="Transport">{EXPENSE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</Select>
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Business (optional)" htmlFor="e-biz">
                    <Select id="e-biz" name="business_id" defaultValue={office.selectedBusiness?.id ?? ""}>
                      <option value="">None</option>
                      {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </Select>
                  </Field>
                </div>
                <div className="sm:col-span-2">
                  <Field label="Receipt" htmlFor="e-receipt" hint="Photo or PDF, up to 4 MB.">
                    <input id="e-receipt" name="receipt" type="file" accept="image/*,application/pdf" className="block w-full text-sm" />
                  </Field>
                </div>
                <div className="sm:col-span-2"><Field label="Note" htmlFor="e-note"><Textarea id="e-note" name="note" rows={2} maxLength={2000} placeholder="e.g. Taxi to the Prova client meeting" /></Field></div>
                <div><Button type="submit">Send claim</Button></div>
              </form>
            </CardBody>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
