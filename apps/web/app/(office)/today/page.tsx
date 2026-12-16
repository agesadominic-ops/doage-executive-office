import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { isOverdue, todayIn } from "@doage/core";
import { AgendaList, type AgendaRow } from "@/components/office/agenda-list";
import { Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { setActionStatus } from "../agenda/actions";

export const metadata = { title: "Today" };

function greeting(timeZone: string) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone }).format(new Date()));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const query = await searchParams;
  const office = await requireOffice();
  const tz = office.profile.timezone;
  const today = todayIn(tz);

  let q = office.supabase
    .from("action_items")
    .select("id, title, description, status, priority, due_date, owner_membership_id, owner_label, business_id")
    .eq("org_id", office.org.id)
    .in("status", ["open", "in_progress", "blocked"])
    .order("due_date", { ascending: true, nullsFirst: false })
    .limit(200);
  if (office.selectedBusiness) q = q.eq("business_id", office.selectedBusiness.id);
  const [{ data: items }, people, { count: memberCount }] = await Promise.all([
    q.returns<AgendaRow[]>(),
    listPeople(office),
    office.supabase.from("memberships").select("id", { count: "exact", head: true }).eq("org_id", office.org.id),
  ]);
  const open = items ?? [];
  const overdue = open.filter((i) => isOverdue(i, today));
  const dueToday = open.filter((i) => i.due_date === today);
  const mine = open.filter((i) => i.owner_membership_id === office.membership.id);
  const focus = [...overdue, ...dueToday.filter((i) => !overdue.includes(i))].slice(0, 8);

  const setup = [
    { done: office.aal === "aal2", label: "Turn on two-factor authentication", href: "/settings/security" },
    { done: office.businesses.length > 0, label: "Add your businesses", href: "/portfolio" },
    { done: (memberCount ?? 0) > 1, label: "Invite an assistant or colleague", href: "/settings/team", show: office.can("members.manage") },
    { done: open.length > 0, label: "Put your first actions on the agenda", href: "/agenda" },
  ].filter((s) => s.show !== false);

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">
          {new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: tz }).format(new Date())}
        </p>
        <h1 className="text-4xl font-semibold text-navy-900">{greeting(tz)}, {office.profile.fullName.split(" ")[0]}</h1>
        <p className="mt-1 text-sm text-muted">{office.selectedBusiness ? `Showing ${office.selectedBusiness.name}.` : `Across ${office.businesses.length} businesses.`}</p>
      </div>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-4">
        {[
          { label: "Overdue", value: overdue.length, tone: overdue.length ? "text-danger" : "text-navy-900" },
          { label: "Due today", value: dueToday.length, tone: "text-navy-900" },
          { label: "Owned by you", value: mine.length, tone: "text-navy-900" },
          { label: "Open actions", value: open.length, tone: "text-navy-900" },
        ].map((s) => (
          <Link key={s.label} href="/agenda">
            <Card className="p-4 hover:border-gold-500">
              <p className="text-xs uppercase tracking-wide text-muted">{s.label}</p>
              <p className={`mt-1 font-display text-3xl font-semibold ${s.tone}`}>{s.value}</p>
            </Card>
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Needs attention today" description="Overdue and due-today actions" action={<Link href="/agenda" className="text-xs text-navy-900 underline">Full agenda</Link>} />
          <CardBody>
            <AgendaList
              items={focus}
              today={today}
              ownerName={(id) => people.find((p) => p.membershipId === id)?.name ?? null}
              businessName={(id) => office.businesses.find((b) => b.id === id)?.name ?? null}
              onStatus={setActionStatus}
              back="/today"
              canManage={office.can("agenda.manage")}
            />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Set up your office" />
          <CardBody>
            <ul className="space-y-3 text-sm">
              {setup.map((s) => (
                <li key={s.label}>
                  <Link href={s.href} className="flex items-center gap-2 hover:underline">
                    {s.done ? <CheckCircle2 size={16} className="text-success" /> : <Circle size={16} className="text-muted" />}
                    <span className={s.done ? "text-muted line-through" : ""}>{s.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-5 border-t border-line pt-4 text-xs text-muted">
              Coming next: connected mailboxes, the Pending Matters Register and the daily briefing (Phase 2), then calendar, booking and meeting notes (Phase 3).
            </p>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
