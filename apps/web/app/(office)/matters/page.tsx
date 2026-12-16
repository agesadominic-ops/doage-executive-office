import Link from "next/link";
import { matterUrgency, type MatterStatus } from "@doage/core";
import { MATTER_COLUMNS, MatterList, type MatterRow } from "@/components/office/matter-list";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { cn } from "@/lib/utils";
import { addMatter, setMatterStatus } from "./actions";

export const metadata = { title: "Pending matters" };

type View = "mine" | "waiting" | "progress" | "open" | "filtered" | "done";
const VIEWS: Record<View, { label: string; statuses: MatterStatus[] }> = {
  mine: { label: "Needs me", statuses: ["overdue", "awaiting_my_response", "new"] },
  waiting: { label: "Waiting on others", statuses: ["awaiting_external_response", "delegated"] },
  progress: { label: "In progress", statuses: ["in_progress"] },
  open: { label: "All open", statuses: ["overdue", "awaiting_my_response", "new", "in_progress", "delegated", "awaiting_external_response"] },
  filtered: { label: "Filtered out", statuses: ["overdue", "awaiting_my_response", "new", "in_progress", "delegated", "awaiting_external_response"] },
  done: { label: "Resolved and closed", statuses: ["resolved", "closed"] },
};

export default async function MattersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const office = await requireOffice();
  const view: View = params.view && params.view in VIEWS ? (params.view as View) : "mine";

  let q = office.supabase
    .from("matters")
    .select(MATTER_COLUMNS)
    .eq("org_id", office.org.id)
    .in("status", VIEWS[view].statuses)
    .order("last_activity_at", { ascending: view === "waiting" })
    .limit(300);
  if (office.selectedBusiness) q = q.eq("business_id", office.selectedBusiness.id);
  // The assistant's "no reply needed" matters stay open but move out of the way, into Filtered out.
  q = view === "filtered" ? q.eq("triage", "noise") : view === "done" ? q : q.or("triage.is.null,triage.neq.noise");
  let counts = office.supabase.from("matters").select("status, triage").eq("org_id", office.org.id).not("status", "in", "(resolved,closed)");
  if (office.selectedBusiness) counts = counts.eq("business_id", office.selectedBusiness.id);
  const [{ data }, { data: open }, people] = await Promise.all([q.returns<MatterRow[]>(), counts.returns<Array<{ status: MatterStatus; triage: string | null }>>(), listPeople(office)]);

  const items = (data ?? []).sort((a, b) => (view === "mine" || view === "open" ? matterUrgency(a.status) - matterUrgency(b.status) : 0));
  const count = (k: View) => (open ?? []).filter((m) => VIEWS[k].statuses.includes(m.status) && (k === "filtered") === (m.triage === "noise")).length;
  const businessName = (id: string | null) => office.businesses.find((b) => b.id === id)?.name ?? null;
  const personName = (id: string | null) => people.find((p) => p.membershipId === id)?.name ?? null;
  const active = people.filter((p) => p.status === "active");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold text-navy-900">Pending matters</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Outstanding issues across {office.selectedBusiness ? office.selectedBusiness.name : "all your businesses"}. Emails that ask you something
          open a matter automatically. Reading an email never resolves it: only you mark a matter resolved or closed.
        </p>
      </div>
      {params.error ? <Notice tone="error">{params.error}</Notice> : null}
      {params.notice ? <Notice tone="success">{params.notice}</Notice> : null}

      <nav className="flex flex-wrap gap-2" aria-label="Matter views">
        {(Object.entries(VIEWS) as Array<[View, (typeof VIEWS)[View]]>).map(([key, v]) => (
          <Link
            key={key}
            href={key === "mine" ? "/matters" : `/matters?view=${key}`}
            className={cn("rounded-full border px-3 py-1 text-sm", key === view ? "border-navy-900 bg-navy-900 text-white" : "border-line hover:bg-navy-50")}
          >
            {v.label}{key !== "done" ? ` (${count(key)})` : ""}
          </Link>
        ))}
      </nav>

      <Card>
        <CardBody>
          <MatterList
            items={items}
            businessName={businessName}
            personName={personName}
            people={active}
            onStatus={setMatterStatus}
            back={view === "mine" ? "/matters" : `/matters?view=${view}`}
            empty={view === "mine" ? "Nothing needs you right now" : "No matters here"}
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Add a matter" description="For something that did not start in email: a call, a meeting or a promise." />
        <CardBody>
          <form action={addMatter} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Matter" htmlFor="title"><Input id="title" name="title" required maxLength={300} /></Field></div>
            <Field label="Business" htmlFor="business_id">
              <Select id="business_id" name="business_id" defaultValue={office.selectedBusiness?.id ?? ""}>
                <option value="">None</option>
                {office.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="Who it involves" htmlFor="counterpart_name"><Input id="counterpart_name" name="counterpart_name" maxLength={200} /></Field>
            <Field label="Due date" htmlFor="due_date"><Input id="due_date" name="due_date" type="date" /></Field>
            <div className="sm:col-span-2"><Field label="Notes" htmlFor="summary"><Textarea id="summary" name="summary" maxLength={4000} /></Field></div>
            <div><Button type="submit">Add matter</Button></div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
