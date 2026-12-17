import Link from "next/link";
import { Bot, CalendarPlus, Check, CheckCircle2, Circle, Gavel, Mic, MoonStar, PartyPopper, Send, Sun, Sunrise, Target, Upload } from "lucide-react";
import { daysWaiting, isOverdue, matterUrgency, todayIn } from "@doage/core";
import { AgendaList, type AgendaRow } from "@/components/office/agenda-list";
import { COMMITMENT_COLUMNS, CommitmentList, type CommitmentRow } from "@/components/office/commitment-list";
import { MATTER_COLUMNS, MatterList, type MatterRow } from "@/components/office/matter-list";
import { Card, CardBody, CardHeader, Notice } from "@/components/ui/card";
import { requireOffice } from "@/lib/context";
import { listPeople } from "@/lib/people";
import { daysFromNow } from "@/lib/utils";
import { pct, planProgress } from "@/lib/strategy";
import { loadPlan, position, results } from "@/lib/strategy-data";
import { ProgressBar, statusFromRatio } from "@/components/office/strategy";
import { setActionStatus } from "../agenda/actions";
import { setMatterStatus } from "../matters/actions";
import { setCommitmentStatus, setPriorityDone } from "../office/actions";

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
  let mq = office.supabase
    .from("matters")
    .select(MATTER_COLUMNS)
    .eq("org_id", office.org.id)
    .not("status", "in", "(resolved,closed)")
    .or("triage.is.null,triage.neq.noise")
    .order("last_activity_at", { ascending: false })
    .limit(300);
  if (office.selectedBusiness) mq = mq.eq("business_id", office.selectedBusiness.id);
  const weekAhead = daysFromNow(7).toISOString().slice(0, 10);
  let cq = office.supabase
    .from("commitments")
    .select(COMMITMENT_COLUMNS)
    .eq("org_id", office.org.id)
    .eq("status", "open")
    .eq("direction", "mine")
    .lte("due_date", weekAhead)
    .order("due_date")
    .limit(8);
  if (office.selectedBusiness) cq = cq.eq("business_id", office.selectedBusiness.id);
  const [{ data: items }, people, { count: memberCount }, { data: matterRows }, { count: mailboxCount }, { data: priorityRows }, { data: promiseRows }] = await Promise.all([
    q.returns<AgendaRow[]>(),
    listPeople(office),
    office.supabase.from("memberships").select("id", { count: "exact", head: true }).eq("org_id", office.org.id),
    mq.returns<MatterRow[]>(),
    office.supabase.from("mail_accounts").select("id", { count: "exact", head: true }).eq("org_id", office.org.id),
    office.supabase
      .from("priorities")
      .select("id, title, matter_id")
      .eq("membership_id", office.membership.id)
      .eq("horizon", "today")
      .is("done_at", null)
      .order("position")
      .limit(7)
      .returns<Array<{ id: string; title: string; matter_id: string | null }>>(),
    cq.returns<CommitmentRow[]>(),
  ]);
  let radarQ = office.supabase.from("radar_signals").select("id", { count: "exact", head: true }).eq("org_id", office.org.id)
    .eq("kind", "warning").eq("status", "open").in("importance", ["critical", "high"]);
  if (office.selectedBusiness) radarQ = radarQ.eq("business_id", office.selectedBusiness.id);
  const { count: urgentWarnings } = await radarQ;
  const { count: decisionsWaiting } = office.can("decisions.approve")
    ? await office.supabase.from("decisions").select("id", { count: "exact", head: true }).eq("org_id", office.org.id).in("status", ["in_review", "deferred"])
    : { count: 0 };
  const year = Number(today.slice(0, 4));
  let stratQ = office.supabase.from("strategy_plans").select("id").eq("org_id", office.org.id).eq("year", year).eq("status", "active");
  stratQ = office.selectedBusiness ? stratQ.eq("business_id", office.selectedBusiness.id) : stratQ.is("business_id", null);
  const { data: stratRow } = await stratQ.order("created_at").limit(1).maybeSingle<{ id: string }>();
  const strategy = stratRow ? await loadPlan(office, stratRow.id) : null;
  let strat: { id: string; ratio: number | null; behind: number; mine: number } | null = null;
  if (strategy) {
    const at = position(strategy.plan.year, tz);
    const res = results(strategy.kpis, strategy.months, "year", at);
    const ratios = new Map([...res].map(([k, v]) => [k, v.ratio]));
    strat = {
      id: strategy.plan.id,
      ratio: planProgress(strategy.objectives, strategy.kpis, ratios),
      behind: [...res.values()].filter((r) => r.status === "off_track" || r.status === "at_risk").length,
      mine: strategy.kpis.filter((k) => k.owner_membership_id === office.membership.id).length,
    };
  }
  // A friendly look back at the week: what you finished, and on which days.
  const weekAgo = daysFromNow(-6).toISOString();
  const [{ data: doneRows }, { data: figureRows }] = await Promise.all([
    office.supabase.from("action_items").select("updated_at").eq("org_id", office.org.id).eq("owner_membership_id", office.membership.id)
      .eq("status", "done").gte("updated_at", weekAgo).limit(500).returns<{ updated_at: string }[]>(),
    office.supabase.from("strategy_kpi_entries").select("created_at").eq("org_id", office.org.id).eq("entered_by", office.user.id)
      .gte("created_at", weekAgo).limit(500).returns<{ created_at: string }[]>(),
  ]);
  const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso));
  const activeDays = new Set([...(doneRows ?? []).map((r) => dayKey(r.updated_at)), ...(figureRows ?? []).map((r) => dayKey(r.created_at))]);
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = daysFromNow(i - 6);
    return { key: dayKey(d.toISOString()), label: new Intl.DateTimeFormat("en-GB", { weekday: "narrow", timeZone: tz }).format(d) };
  });
  const doneThisWeek = (doneRows ?? []).length;
  const priorities = priorityRows ?? [];
  const promises = promiseRows ?? [];
  const matters = matterRows ?? [];
  const now = new Date();
  const repliesOwed = matters
    .filter((m) => m.status === "overdue" || m.status === "awaiting_my_response" || m.status === "new")
    .sort((a, b) => matterUrgency(a.status) - matterUrgency(b.status) || b.last_activity_at.localeCompare(a.last_activity_at));
  const waitingOn = matters
    .filter((m) => m.status === "awaiting_external_response" || m.status === "delegated")
    .sort((a, b) => a.last_activity_at.localeCompare(b.last_activity_at));
  const newToday = matters.filter((m) => daysWaiting(m.last_activity_at, now) === 0 && m.status === "awaiting_my_response");
  const overdueMatters = matters.filter((m) => m.status === "overdue");
  const open = items ?? [];
  const overdue = open.filter((i) => isOverdue(i, today));
  const dueToday = open.filter((i) => i.due_date === today);
  const focus = [...overdue, ...dueToday.filter((i) => !overdue.includes(i))].slice(0, 8);

  const setup = [
    { done: office.aal === "aal2", label: "Turn on two-factor authentication", href: "/settings/security" },
    { done: office.businesses.length > 0, label: "Add your businesses", href: "/portfolio" },
    { done: (memberCount ?? 0) > 1, label: "Invite an assistant or colleague", href: "/settings/team", show: office.can("members.manage") },
    { done: (mailboxCount ?? 0) > 0, label: "Connect your mailboxes", href: "/settings/mail" },
    { done: open.length > 0, label: "Put your first actions on the agenda", href: "/agenda" },
  ].filter((s) => s.show !== false);
  const setupLeft = setup.some((s) => !s.done);

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-600">
          {new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: tz }).format(new Date())}
        </p>
        <h1 className="flex items-center gap-3 text-3xl sm:text-4xl font-semibold text-navy-900">
          <span className="grid size-10 place-items-center rounded-full bg-gold-100 text-gold-600 animate-pop">
            {greeting(tz) === "Good morning" ? <Sunrise size={20} /> : greeting(tz) === "Good afternoon" ? <Sun size={20} /> : <MoonStar size={20} />}
          </span>
          {greeting(tz)}, {office.profile.fullName.split(" ")[0]}
        </h1>
        <p className="mt-1 text-sm text-muted">{office.selectedBusiness ? `Showing ${office.selectedBusiness.name}.` : `Across ${office.businesses.length} businesses.`}</p>
      </div>
      <nav aria-label="Quick actions" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {[
          { href: "/tasks", label: "Delegate a task", icon: <Send size={16} /> },
          { href: "/meetings/record", label: "Record a meeting", icon: <Mic size={16} /> },
          { href: "/booking/schedule", label: "Schedule a meeting", icon: <CalendarPlus size={16} /> },
          ...(office.has("committee") ? [{ href: "/decisions", label: "Something on my mind", icon: <Gavel size={16} /> }] : []),
          ...(office.has("agents") ? [{ href: "/agents", label: "Ask a director", icon: <Bot size={16} /> }] : []),
          { href: "/knowledge", label: "Upload a document", icon: <Upload size={16} /> },
        ].map((a) => (
          <Link key={a.href} href={a.href}
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-line bg-white px-4 text-sm font-medium text-navy-900 shadow-sm hover:border-gold-500 active:bg-ivory-100">
            <span className="text-gold-600">{a.icon}</span>{a.label}
          </Link>
        ))}
      </nav>
      {query.error ? <Notice tone="error">{query.error}</Notice> : null}
      {query.notice ? <Notice tone="success">{query.notice}</Notice> : null}
      {urgentWarnings ? (
        <Link href="/radar" className="flex items-center justify-between gap-3 rounded-[var(--radius-card)] border border-red-200 bg-red-50 px-4 py-3 text-sm text-navy-900">
          <span><span className="font-semibold">{urgentWarnings} urgent warning{urgentWarnings === 1 ? "" : "s"}</span> on the Opportunity Radar</span>
          <span aria-hidden>→</span>
        </Link>
      ) : null}
      {decisionsWaiting ? (
        <Link href="/decisions" className="flex items-center justify-between gap-3 rounded-[var(--radius-card)] border border-gold-500 bg-gold-100/50 px-4 py-3 text-sm text-navy-900">
          <span><span className="font-semibold">{decisionsWaiting} decision{decisionsWaiting === 1 ? "" : "s"}</span> waiting for you in the Decision Room</span>
          <span aria-hidden>→</span>
        </Link>
      ) : null}

      {strat ? (
        <Link href={`/strategy/${strat.id}`} className="block rounded-[var(--radius-card)] bg-navy-900 px-5 py-4 text-ivory-50 transition-opacity hover:opacity-95">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs uppercase tracking-[0.14em] text-gold-400">Strategy {year} · year to date</span>
            <span className="text-sm">
              {strat.behind ? <span className="font-semibold text-amber-300">{strat.behind} KPI{strat.behind === 1 ? "" : "s"} need attention</span> : <span className="text-ivory-50/80">All KPIs with figures are on track</span>}
              {strat.mine ? <span className="text-ivory-50/70"> · {strat.mine} yours</span> : null}
            </span>
          </div>
          <div className="mt-2 flex items-center gap-4">
            <span className="font-display text-4xl font-semibold tabular-nums">{pct(strat.ratio)}</span>
            <ProgressBar ratio={strat.ratio} status={statusFromRatio(strat.ratio)} className="h-2.5 bg-white/10" />
          </div>
        </Link>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr] sm:gap-4">
        {repliesOwed.length === 0 && overdue.length + overdueMatters.length === 0 ? (
          <Card className="flex items-center gap-4 bg-gradient-to-br from-gold-100/70 to-white p-5">
            <div className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-gold-600 shadow-sm animate-pop"><PartyPopper size={22} /></div>
            <div>
              <p className="font-display text-2xl font-semibold text-navy-900">You&apos;re all clear</p>
              <p className="text-sm text-muted">No replies owed and nothing overdue. A good moment to think ahead.</p>
            </div>
          </Card>
        ) : (
          <Card className="flex items-center gap-4 p-5">
            <div className="grid size-12 shrink-0 place-items-center rounded-full bg-navy-50 text-navy-800"><Target size={22} /></div>
            <div>
              <p className="font-display text-2xl font-semibold text-navy-900">
                {repliesOwed.length + overdue.length + overdueMatters.length} thing{repliesOwed.length + overdue.length + overdueMatters.length === 1 ? "" : "s"} to clear
              </p>
              <p className="text-sm text-muted">Start with the oldest reply. Each one you clear moves your day forward.</p>
            </div>
          </Card>
        )}
        <Card className="p-5">
          <div className="flex items-baseline justify-between">
            <p className="text-xs uppercase tracking-wide text-muted">Your week</p>
            <p className="text-sm"><span className="font-display text-2xl font-semibold text-navy-900">{doneThisWeek}</span> <span className="text-muted">done</span></p>
          </div>
          <div className="mt-3 flex justify-between" aria-label={`Active on ${activeDays.size} of the last 7 days`}>
            {week.map((d) => (
              <div key={d.key} className="flex flex-col items-center gap-1">
                <span className={`grid size-7 place-items-center rounded-full text-[11px] ${activeDays.has(d.key) ? "bg-gold-500 text-navy-950" : d.key === today ? "border-2 border-dashed border-gold-400 text-muted" : "bg-navy-50 text-muted"}`}>
                  {activeDays.has(d.key) ? <Check size={14} /> : null}
                </span>
                <span className={`text-[10px] ${d.key === today ? "font-semibold text-navy-900" : "text-muted"}`}>{d.label}</span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">{activeDays.has(today) ? "Today counts. Keep it going." : "Finish one task today to light up today's circle."}</p>
        </Card>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        {[
          { label: "Replies owed", value: repliesOwed.length, tone: repliesOwed.length ? "text-warning" : "text-navy-900", href: "/matters" },
          { label: "Waiting on others", value: waitingOn.length, tone: "text-navy-900", href: "/matters?view=waiting" },
          { label: "Overdue", value: overdue.length + overdueMatters.length, tone: overdue.length + overdueMatters.length ? "text-danger" : "text-navy-900", href: "/matters" },
          { label: "Open actions", value: open.length, tone: "text-navy-900", href: "/agenda" },
        ].map((s) => (
          <Link key={s.label} href={s.href}>
            <Card className="h-full p-4 transition-colors hover:border-gold-500 active:bg-ivory-50">
              <p className="text-xs uppercase tracking-wide text-muted">{s.label}</p>
              <p className={`mt-1 font-display text-4xl font-semibold leading-none sm:text-3xl ${s.tone}`}>{s.value}</p>
            </Card>
          </Link>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Your priorities today" description="Only you can see these." action={<Link href="/office" className="text-xs text-navy-900 underline">My office</Link>} />
          <CardBody>
            {priorities.length === 0 ? (
              <p className="text-sm text-muted">
                No priorities set for today. <Link href="/office" className="underline">Choose up to three</Link> to keep the day focused.
              </p>
            ) : (
              <ol className="space-y-2">
                {priorities.map((p, i) => (
                  <li key={p.id} className="flex items-center gap-3">
                    <span className="font-display text-lg font-semibold text-gold-600">{i + 1}</span>
                    <span className="flex-1 text-sm text-ink">
                      {p.matter_id ? <Link href={`/matters/${p.matter_id}`} className="hover:underline">{p.title}</Link> : p.title}
                    </span>
                    <form action={setPriorityDone}>
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="done" value="true" />
                      <input type="hidden" name="back" value="/today" />
                      <button className="rounded-md border border-line px-3 py-2 text-sm sm:px-2 sm:py-1 sm:text-xs hover:bg-navy-50">Done</button>
                    </form>
                  </li>
                ))}
              </ol>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Promises due" description="What you promised, due within a week" action={<Link href="/office" className="text-xs text-navy-900 underline">All commitments</Link>} />
          <CardBody className="py-1">
            <CommitmentList
              items={promises}
              today={today}
              back="/today"
              onStatus={setCommitmentStatus}
              businessName={(id) => office.businesses.find((b) => b.id === id)?.name ?? null}
              empty="No promises due this week"
            />
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Your briefing"
          description={
            mailboxCount
              ? `${newToday.length} new email${newToday.length === 1 ? "" : "s"} asking for you today, ${repliesOwed.length} repl${repliesOwed.length === 1 ? "y" : "ies"} owed in all, and ${waitingOn.filter((m) => daysWaiting(m.last_activity_at, now) >= 3).length} people you have waited on for 3 days or more.`
              : "Connect your mailboxes and this briefing fills with what is waiting on you."
          }
          action={<Link href="/matters" className="text-xs text-navy-900 underline">All pending matters</Link>}
        />
        <CardBody className="grid gap-6 lg:grid-cols-2">
          <div>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Responses required</h3>
            <MatterList
              items={repliesOwed.slice(0, 8)}
              businessName={(id) => office.businesses.find((b) => b.id === id)?.name ?? null}
              personName={(id) => people.find((p) => p.membershipId === id)?.name ?? null}
              people={[]}
              onStatus={setMatterStatus}
              back="/today"
              compact
              empty="No replies owed"
            />
          </div>
          <div>
            <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">People you are waiting for</h3>
            <MatterList
              items={waitingOn.slice(0, 8)}
              businessName={(id) => office.businesses.find((b) => b.id === id)?.name ?? null}
              personName={(id) => people.find((p) => p.membershipId === id)?.name ?? null}
              people={[]}
              onStatus={setMatterStatus}
              back="/today"
              compact
              empty="Nobody owes you a reply"
            />
          </div>
        </CardBody>
      </Card>

      <div className={`grid gap-6 ${setupLeft ? "lg:grid-cols-3" : ""}`}>
        <Card className={setupLeft ? "lg:col-span-2" : ""}>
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

        {setupLeft ? <Card>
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
          </CardBody>
        </Card> : null}
      </div>
    </div>
  );
}
