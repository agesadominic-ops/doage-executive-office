import { AtSign, Briefcase, ClipboardList, KeyRound, LayoutDashboard, LogOut, Mail, ScrollText, Settings, Users, Inbox, NotebookPen, Library, CalendarClock, Menu, Gavel, Radar, Mic, CalendarDays, FolderKanban, ListChecks, Bot, Bell, Target, Building2, ShieldCheck, Plane, Handshake, Database } from "lucide-react";
import Link from "next/link";
import { BusinessSwitcher } from "@/components/office/business-switcher";
import { OrganisationSwitcher } from "@/components/office/organisation-switcher";
import { SideNav } from "@/components/office/side-nav";
import { MobileNav, type MobileSection } from "@/components/office/mobile-nav";
import { MyInvitations, type MyInvitation } from "@/components/office/my-invitations";
import { requireOffice } from "@/lib/context";
import { ROLES } from "@doage/core";
import { isLogoUrl } from "@/lib/logos";
import { signOut } from "../(auth)/login/actions";
import { selectBusiness, selectOrganisation } from "./actions";

export default async function OfficeLayout({ children }: { children: React.ReactNode }) {
  const office = await requireOffice();
  const { count: owed } = await office.supabase
    .from("matters")
    .select("id", { count: "exact", head: true })
    .eq("org_id", office.org.id)
    .in("status", ["new", "awaiting_my_response", "overdue"])
    .or("triage.is.null,triage.neq.noise");
  const repliesOwed = owed ?? 0;
  const { count: mine } = await office.supabase
    .from("action_items")
    .select("id", { count: "exact", head: true })
    .eq("org_id", office.org.id)
    .eq("owner_membership_id", office.membership.id)
    .neq("created_by", office.user.id)
    .in("status", ["open", "in_progress", "blocked"]);
  const myTasks = mine ?? 0;
  const { count: unread } = await office.supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", office.user.id)
    .is("read_at", null);
  const alerts = unread ?? 0;
  let pendingSignups = 0;
  if (office.platformAdmin) {
    const { data: orgs } = await office.supabase.rpc("admin_organisations");
    pendingSignups = ((orgs ?? []) as { status: string }[]).filter((o) => o.status === "pending").length;
  }
  let pendingRequests = 0;
  if (office.can("members.manage")) {
    let q = office.supabase.from("staff_requests").select("id", { count: "exact", head: true }).eq("org_id", office.org.id).eq("status", "pending");
    if (!office.platformAdmin) q = q.neq("membership_id", office.membership.id);
    const { count } = await q;
    pendingRequests = count ?? 0;
  }
  // Someone already in an office who was invited to another company can join it from any page.
  const { data: invited } = await office.supabase.rpc("my_invitations");
  const invitations = (invited ?? []) as MyInvitation[];
  const i = 18;
  const sections: MobileSection[] = [
    { title: "", links: [
      { href: "/today", label: "Today", icon: <LayoutDashboard size={i} /> },
      { href: "/tasks", label: "Tasks", icon: <ListChecks size={i} />, badge: myTasks },
      { href: "/matters", label: "Pending matters", icon: <Inbox size={i} />, badge: repliesOwed },
      { href: "/mail", label: "Mail", icon: <Mail size={i} /> },
      { href: "/agenda", label: "Agenda", icon: <ClipboardList size={i} /> },
      { href: "/meetings", label: "Meetings", icon: <Mic size={i} /> },
    ] },
    { title: "Business", links: [
      { href: "/strategy", label: "Strategy and KPIs", icon: <Target size={i} /> },
      { href: "/portfolio", label: "Portfolio", icon: <Briefcase size={i} /> },
      { href: "/pipeline", label: "Sales pipeline", icon: <Handshake size={i} /> },
      { href: "/projects", label: "Projects", icon: <FolderKanban size={i} /> },
      { href: "/requests", label: "Leave and expenses", icon: <Plane size={i} />, badge: pendingRequests },
      { href: "/knowledge", label: "Documents", icon: <Library size={i} /> },
    ] },
    { title: "Advisors", links: ([
      { key: "committee", href: "/decisions", label: "Decision Room", icon: <Gavel size={i} /> },
      { key: "agents", href: "/agents", label: "AI management team", icon: <Bot size={i} /> },
      { key: "radar", href: "/radar", label: "Opportunity Radar", icon: <Radar size={i} /> },
    ] as const).filter((l) => office.offers(l.key)).map((l) => office.has(l.key)
      ? { href: l.href, label: l.label, icon: l.icon }
      : { href: `/access?feature=${l.key}`, label: l.label, icon: l.icon, locked: true }) },
    ...(office.platformAdmin ? [{ title: "Administration", links: [{ href: "/admin", label: "Sign-ups and companies", icon: <ShieldCheck size={i} />, badge: pendingSignups }] }] : []),
    { title: "More", folded: true, links: [
      { href: "/office", label: "My office", icon: <NotebookPen size={i} /> },
      { href: "/booking", label: "Booking", icon: <CalendarClock size={i} /> },
      ...office.businesses.map((b) => ({ href: `/businesses/${b.slug}`, label: b.name, icon: <Building2 size={i} /> })),
    ] },
    { title: "Settings", folded: true, links: [
      ...(office.can("members.manage") ? [{ href: "/settings/team", label: "Team and access", icon: <Users size={i} /> }] : []),
      { href: "/settings/mail", label: "Mail accounts", icon: <AtSign size={i} /> },
      { href: "/settings/calendars", label: "Calendars", icon: <CalendarDays size={i} /> },
      { href: "/settings/organisation", label: "Organisation", icon: <Settings size={i} /> },
      { href: "/settings/security", label: "Security and email", icon: <KeyRound size={i} /> },
      { href: "/settings/data", label: "Data and backups", icon: <Database size={i} /> },
      ...(office.can("audit.read") ? [{ href: "/settings/audit", label: "Audit log", icon: <ScrollText size={i} /> }] : []),
    ] },
  ].filter((section) => section.links.length > 0);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
      <aside className="hidden flex-col bg-navy-900 px-4 py-6 lg:flex">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/doage-logo-horizontal-on-dark.svg" alt="DOAGE Executive Office" className="mb-8 h-10 w-auto self-start px-2" />
        <SideNav sections={sections} />
        <div className="mt-6 border-t border-navy-800 px-3 pt-4">
          {isLogoUrl(office.org.branding?.logo_url) ? (
            <div className="mb-3 inline-flex rounded-md bg-white p-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={office.org.branding.logo_url} alt={office.org.name} className="h-8 w-auto max-w-[180px] object-contain" />
            </div>
          ) : null}
          <p className="truncate text-sm text-ivory-100">{office.profile.fullName}</p>
          <p className="truncate text-xs text-muted-dark">{ROLES[office.membership.role].name} · {office.org.name}</p>
          {office.organisations.length > 1 ? (
            <OrganisationSwitcher organisations={office.organisations} selected={office.org.id} action={selectOrganisation} />
          ) : null}
          <form action={signOut} className="mt-3">
            <button type="submit" className="flex items-center gap-2 text-xs text-muted-dark hover:text-ivory-100">
              <LogOut size={14} /> Sign out
            </button>
          </form>
          <p className="mt-4 text-[11px] text-muted-dark/70">Designed and built by Stir Up Agency</p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-white/95 px-4 pb-2.5 pt-[calc(env(safe-area-inset-top)+0.625rem)] backdrop-blur lg:static lg:px-8 lg:py-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/doage-mark-on-light.svg" alt="DOAGE Executive Office" className="size-9 shrink-0 lg:hidden" />
          <div className="min-w-0 flex-1 lg:flex-none">
            <BusinessSwitcher businesses={office.businesses} selected={office.selectedBusiness?.slug ?? null} action={selectBusiness} />
          </div>
          <Link href="/alerts" aria-label={alerts ? `Alerts, ${alerts} unread` : "Alerts"} className="relative ml-auto rounded-full p-2 text-navy-800 hover:bg-ivory-100">
            <Bell size={20} />
            {alerts ? <span className="absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-gold-500 px-1 text-center text-[11px] font-semibold leading-5 text-navy-950">{alerts > 99 ? "99+" : alerts}</span> : null}
          </Link>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-[calc(env(safe-area-inset-bottom)+6rem)] pt-5 sm:pt-8 lg:px-8 lg:pb-8">
          {invitations.length ? <div className="mb-5"><MyInvitations invitations={invitations} back="/today" compact /></div> : null}
          {children}
        </main>
      </div>
      <MobileNav
        tabs={[
          { href: "/today", label: "Today", icon: <LayoutDashboard size={22} /> },
          { href: "/matters", label: "Matters", icon: <Inbox size={22} />, badge: repliesOwed },
          { href: "/mail", label: "Mail", icon: <Mail size={22} /> },
          { href: "/tasks", label: "Tasks", icon: <ListChecks size={22} />, badge: myTasks },
        ]}
        sections={sections}
        more={<Menu size={22} />}
        account={
          <>
            <p className="truncate text-sm font-medium text-ivory-50">{office.profile.fullName}</p>
            <p className="truncate text-xs text-muted-dark">{ROLES[office.membership.role].name} · {office.org.name}</p>
            {office.organisations.length > 1 ? (
              <OrganisationSwitcher organisations={office.organisations} selected={office.org.id} action={selectOrganisation} />
            ) : null}
            <form action={signOut} className="mt-3">
              <button type="submit" className="flex h-10 items-center gap-2 text-sm text-muted-dark hover:text-ivory-100">
                <LogOut size={16} /> Sign out
              </button>
            </form>
            <p className="mt-3 text-[11px] text-muted-dark/70">Designed and built by Stir Up Agency</p>
          </>
        }
      />
    </div>
  );
}
