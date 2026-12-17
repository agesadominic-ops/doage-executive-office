import "server-only";
import type { Office } from "@/lib/context";
import { listPeople } from "@/lib/people";
import type { Cell, Sheet } from "@/lib/xlsx";

/**
 * What can be downloaded as Excel. Every query runs with the person's own session, so row-level
 * security decides what is in the file: people only get what they can already see in the app.
 */
export const EXPORTS = [
  { key: "tasks", label: "Tasks" },
  { key: "targets", label: "Targets and figures" },
  { key: "issues", label: "Project issues" },
  { key: "deals", label: "Sales pipeline" },
  { key: "contacts", label: "Contacts" },
  { key: "requests", label: "Leave and expenses" },
] as const;
export type ExportKind = (typeof EXPORTS)[number]["key"] | "all";
export const isExportKind = (k: string): k is ExportKind => k === "all" || EXPORTS.some((e) => e.key === k);

const LIMIT = 10_000;
const label = (s: string | null | undefined) => (s ? (s.charAt(0).toUpperCase() + s.slice(1)).replace(/_/g, " ") : "");
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

type Lookups = { person: (id: string | null) => string; business: (id: string | null) => string };

async function lookups(office: Office): Promise<Lookups> {
  const people = await listPeople(office);
  const names = new Map(people.map((p) => [p.membershipId, p.name]));
  const biz = new Map(office.businesses.map((b) => [b.id, b.name]));
  return { person: (id) => (id ? names.get(id) ?? "" : ""), business: (id) => (id ? biz.get(id) ?? "" : "") };
}

async function rows<T>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data ?? [];
}

type R = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));

const BUILDERS: Record<Exclude<ExportKind, "all">, (office: Office, l: Lookups) => Promise<Sheet[]>> = {
  async tasks(office, l) {
    const data = await rows<R>(office.supabase.from("action_items")
      .select("title, description, business_id, owner_type, owner_membership_id, owner_label, priority, status, due_date, completed_at, created_at")
      .eq("org_id", office.org.id).order("due_date", { ascending: true, nullsFirst: false }).limit(LIMIT));
    return [{
      name: "Tasks",
      columns: [{ header: "Task", width: 40 }, { header: "Business", width: 18 }, { header: "Owner", width: 22 }, { header: "Priority" }, { header: "Status", width: 12 },
        { header: "Due", width: 12 }, { header: "Completed", width: 12 }, { header: "Created", width: 12 }, { header: "Details", width: 50 }],
      rows: data.map((t): Cell[] => [s(t.title), l.business(s(t.business_id)), t.owner_type === "agent" ? `${s(t.owner_label) ?? "AI team"} (AI)` : l.person(s(t.owner_membership_id)) || s(t.owner_label),
        label(s(t.priority)), label(s(t.status)), s(t.due_date), s(t.completed_at)?.slice(0, 10), s(t.created_at)?.slice(0, 10), s(t.description)]),
    }];
  },

  async targets(office, l) {
    const [plans, objectives, kpis, entries] = await Promise.all([
      rows<R>(office.supabase.from("strategy_plans").select("id, year, title, business_id").eq("org_id", office.org.id).limit(LIMIT)),
      rows<R>(office.supabase.from("strategy_objectives").select("id, title, level").eq("org_id", office.org.id).limit(LIMIT)),
      rows<R>(office.supabase.from("strategy_kpis").select("id, plan_id, objective_id, name, unit, currency, direction, baseline, annual_target, frequency, owner_membership_id, status")
        .eq("org_id", office.org.id).limit(LIMIT)),
      rows<R>(office.supabase.from("strategy_kpi_entries").select("kpi_id, entry_date, value, note").eq("org_id", office.org.id).order("entry_date").limit(LIMIT)),
    ]);
    const plan = new Map(plans.map((p) => [p.id, p]));
    const objective = new Map(objectives.map((o) => [o.id, o]));
    const kpi = new Map(kpis.map((k) => [k.id, k]));
    const unit = (k: R) => (k.unit === "currency" ? s(k.currency) ?? "" : k.unit === "percent" ? "%" : "");
    return [{
      name: "Targets",
      columns: [{ header: "Year" }, { header: "Plan", width: 24 }, { header: "Business", width: 18 }, { header: "Goal", width: 34 }, { header: "Level" },
        { header: "Target", width: 30 }, { header: "Owner", width: 22 }, { header: "Unit" }, { header: "Start value" }, { header: "Year target", width: 12 },
        { header: "Better when" }, { header: "Status", width: 12 }],
      rows: kpis.map((k): Cell[] => {
        const p = plan.get(k.plan_id); const o = objective.get(k.objective_id);
        return [num(p?.year), s(p?.title), l.business(s(p?.business_id)), s(o?.title), o?.level === "ceo" ? "CEO" : o?.level === "exco" ? "Exco" : label(s(o?.level)),
          s(k.name), l.person(s(k.owner_membership_id)), unit(k), num(k.baseline), num(k.annual_target), k.direction === "down" ? "Lower" : "Higher", label(s(k.status))];
      }),
    }, {
      name: "Figures",
      columns: [{ header: "Target", width: 30 }, { header: "Date", width: 12 }, { header: "Value", width: 12 }, { header: "Unit" }, { header: "Note", width: 40 }],
      rows: entries.map((e): Cell[] => { const k = kpi.get(e.kpi_id); return [s(k?.name), s(e.entry_date), num(e.value), k ? unit(k) : "", s(e.note)]; }),
    }];
  },

  async issues(office, l) {
    const [projects, issues] = await Promise.all([
      rows<R>(office.supabase.from("projects").select("id, name").eq("org_id", office.org.id).limit(LIMIT)),
      rows<R>(office.supabase.from("project_issues")
        .select("title, description, business_id, project_id, priority, status, assignee_membership_id, assignee_name, assignee_email, assignee_company, due_date, resolved_at, created_at")
        .eq("org_id", office.org.id).order("created_at", { ascending: false }).limit(LIMIT)),
    ]);
    const project = new Map(projects.map((p) => [p.id, s(p.name)]));
    return [{
      name: "Issues",
      columns: [{ header: "Issue", width: 36 }, { header: "Project", width: 22 }, { header: "Business", width: 18 }, { header: "Priority" }, { header: "Status", width: 12 },
        { header: "Assigned to", width: 22 }, { header: "Their email", width: 26 }, { header: "Their company", width: 20 }, { header: "Due", width: 12 },
        { header: "Resolved", width: 12 }, { header: "Raised", width: 12 }, { header: "Details", width: 50 }],
      rows: issues.map((i): Cell[] => [s(i.title), project.get(i.project_id) ?? "", l.business(s(i.business_id)), label(s(i.priority)), label(s(i.status)),
        l.person(s(i.assignee_membership_id)) || s(i.assignee_name), s(i.assignee_email), s(i.assignee_company), s(i.due_date), s(i.resolved_at)?.slice(0, 10),
        s(i.created_at)?.slice(0, 10), s(i.description)]),
    }];
  },

  async deals(office, l) {
    const [contacts, deals] = await Promise.all([
      rows<R>(office.supabase.from("contacts").select("id, full_name").eq("org_id", office.org.id).limit(LIMIT)),
      rows<R>(office.supabase.from("deals")
        .select("name, counterparty, business_id, stage, value_amount, currency, expected_close, next_step, next_step_on, owner_membership_id, contact_id, lost_reason, closed_at, created_at")
        .eq("org_id", office.org.id).order("created_at", { ascending: false }).limit(LIMIT)),
    ]);
    const contact = new Map(contacts.map((c) => [c.id, s(c.full_name)]));
    return [{
      name: "Deals",
      columns: [{ header: "Deal", width: 30 }, { header: "Client", width: 22 }, { header: "Contact", width: 20 }, { header: "Business", width: 18 }, { header: "Stage", width: 12 },
        { header: "Value", width: 14 }, { header: "Currency" }, { header: "Expected close", width: 14 }, { header: "Next step", width: 30 }, { header: "Follow up on", width: 13 },
        { header: "Owner", width: 20 }, { header: "Closed", width: 12 }, { header: "Why lost", width: 30 }, { header: "Added", width: 12 }],
      rows: deals.map((d): Cell[] => [s(d.name), s(d.counterparty), contact.get(d.contact_id) ?? "", l.business(s(d.business_id)), label(s(d.stage)), num(d.value_amount),
        s(d.currency), s(d.expected_close), s(d.next_step), s(d.next_step_on), l.person(s(d.owner_membership_id)), s(d.closed_at)?.slice(0, 10), s(d.lost_reason),
        s(d.created_at)?.slice(0, 10)]),
    }];
  },

  async contacts(office, l) {
    const data = await rows<R>(office.supabase.from("contacts")
      .select("full_name, emails, phone, company, role_title, business_id, owner_membership_id, tags, notes, created_at")
      .eq("org_id", office.org.id).order("full_name").limit(LIMIT));
    return [{
      name: "Contacts",
      columns: [{ header: "Name", width: 24 }, { header: "Email", width: 30 }, { header: "Phone", width: 16 }, { header: "Company", width: 22 }, { header: "Role", width: 18 },
        { header: "Business", width: 18 }, { header: "Owner", width: 20 }, { header: "Tags", width: 18 }, { header: "Notes", width: 40 }, { header: "Added", width: 12 }],
      rows: data.map((c): Cell[] => [s(c.full_name), ((c.emails as string[] | null) ?? []).join(", "), s(c.phone), s(c.company), s(c.role_title), l.business(s(c.business_id)),
        l.person(s(c.owner_membership_id)), ((c.tags as string[] | null) ?? []).join(", "), s(c.notes), s(c.created_at)?.slice(0, 10)]),
    }];
  },

  async requests(office, l) {
    const data = await rows<R>(office.supabase.from("staff_requests")
      .select("membership_id, business_id, kind, status, leave_type, starts_on, ends_on, days, amount, currency, spent_on, category, note, decision_note, decided_at, created_at")
      .eq("org_id", office.org.id).order("created_at", { ascending: false }).limit(LIMIT));
    const leave = data.filter((r) => r.kind === "leave");
    const expenses = data.filter((r) => r.kind === "expense");
    return [{
      name: "Leave",
      columns: [{ header: "Person", width: 22 }, { header: "Type", width: 14 }, { header: "From", width: 12 }, { header: "To", width: 12 }, { header: "Days" },
        { header: "Status", width: 12 }, { header: "Note", width: 30 }, { header: "Reply", width: 30 }, { header: "Asked on", width: 12 }, { header: "Decided on", width: 12 }],
      rows: leave.map((r): Cell[] => [l.person(s(r.membership_id)), label(s(r.leave_type)), s(r.starts_on), s(r.ends_on), num(r.days), label(s(r.status)), s(r.note),
        s(r.decision_note), s(r.created_at)?.slice(0, 10), s(r.decided_at)?.slice(0, 10)]),
    }, {
      name: "Expenses",
      columns: [{ header: "Person", width: 22 }, { header: "Business", width: 18 }, { header: "Spent on", width: 12 }, { header: "Category", width: 16 }, { header: "Amount", width: 12 },
        { header: "Currency" }, { header: "Status", width: 12 }, { header: "Note", width: 30 }, { header: "Reply", width: 30 }, { header: "Claimed on", width: 12 }, { header: "Decided on", width: 12 }],
      rows: expenses.map((r): Cell[] => [l.person(s(r.membership_id)), l.business(s(r.business_id)), s(r.spent_on), s(r.category), num(r.amount), s(r.currency), label(s(r.status)),
        s(r.note), s(r.decision_note), s(r.created_at)?.slice(0, 10), s(r.decided_at)?.slice(0, 10)]),
    }];
  },
};

export async function buildExport(office: Office, kind: ExportKind): Promise<Sheet[]> {
  const l = await lookups(office);
  const kinds = kind === "all" ? EXPORTS.map((e) => e.key) : [kind];
  return (await Promise.all(kinds.map((k) => BUILDERS[k](office, l)))).flat();
}

export function exportFileName(orgName: string, kind: ExportKind, today: string) {
  const what = kind === "all" ? "All data" : EXPORTS.find((e) => e.key === kind)!.label;
  return `${orgName} - ${what} - ${today}.xlsx`.replace(/[\\/:*?"<>|]/g, " ");
}
