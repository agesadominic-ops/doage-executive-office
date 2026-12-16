import { ACTION_PRIORITIES, todayIn } from "@doage/core";
import { AgendaList, type AgendaRow } from "@/components/office/agenda-list";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { labelFor } from "@/lib/portfolio";
import { addAction, setActionStatus } from "./actions";

export const metadata = { title: "Agenda" };

export default async function AgendaPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const showDone = query.show === "all";
  let q = office.supabase
    .from("action_items")
    .select("id, title, description, status, priority, due_date, owner_membership_id, owner_label, business_id")
    .eq("org_id", office.org.id)
    .order("due_date", { ascending: true, nullsFirst: false })
    .limit(300);
  if (!showDone) q = q.in("status", ["open", "in_progress", "blocked"]);
  if (office.selectedBusiness) q = q.eq("business_id", office.selectedBusiness.id);
  const [{ data: items, error }, people] = await Promise.all([q.returns<AgendaRow[]>(), listPeople(office)]);
  if (error) throw new Error(error.message);
  const today = todayIn(office.profile.timezone);
  const canManage = office.can("agenda.manage");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">Live management agenda</p>
          <h1 className="text-3xl sm:text-4xl font-semibold text-navy-900">Agenda</h1>
          <p className="mt-1 text-sm text-muted">Every agreed action has an owner and a deadline. Items missing either are flagged.</p>
        </div>
        <a href={showDone ? "/agenda" : "/agenda?show=all"} className="text-sm text-navy-900 underline">{showDone ? "Hide completed" : "Show completed"}</a>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <Card>
        <CardHeader title={office.selectedBusiness ? `Actions for ${office.selectedBusiness.name}` : "All actions"} description={`${items?.length ?? 0} shown`} />
        <CardBody>
          <AgendaList
            items={items ?? []}
            today={today}
            ownerName={(id) => people.find((p) => p.membershipId === id)?.name ?? null}
            businessName={(id) => office.businesses.find((b) => b.id === id)?.name ?? null}
            onStatus={setActionStatus}
            back="/agenda"
            canManage={canManage}
          />
        </CardBody>
      </Card>

      {canManage ? (
        <Card>
          <CardHeader title="Add an action" />
          <CardBody>
            <form action={addAction} className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label="Action" htmlFor="title"><Input id="title" name="title" required minLength={2} maxLength={300} /></Field></div>
              <Field label="Business" htmlFor="business_id">
                <Select id="business_id" name="business_id" defaultValue={office.selectedBusiness?.id ?? ""}>
                  <option value="">Personal (only you see it)</option>
                  {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </Select>
              </Field>
              <Field label="Due date" htmlFor="due_date"><Input id="due_date" name="due_date" type="date" /></Field>
              <Field label="Owner (team member)" htmlFor="owner_membership_id">
                <Select id="owner_membership_id" name="owner_membership_id" defaultValue={office.membership.id}>
                  <option value="">Someone outside the platform</option>
                  {people.filter((p) => p.status === "active").map((p) => <option key={p.membershipId} value={p.membershipId}>{p.name}</option>)}
                </Select>
              </Field>
              <Field label="Owner (if outside the platform)" htmlFor="owner_label"><Input id="owner_label" name="owner_label" maxLength={120} /></Field>
              <Field label="Priority" htmlFor="priority">
                <Select id="priority" name="priority" defaultValue="normal">
                  {ACTION_PRIORITIES.map((p) => <option key={p} value={p}>{labelFor(p)}</option>)}
                </Select>
              </Field>
              <div className="sm:col-span-2"><Field label="Notes" htmlFor="description"><Textarea id="description" name="description" maxLength={5000} /></Field></div>
              <div className="sm:col-span-2"><Button type="submit">Add to agenda</Button></div>
            </form>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
