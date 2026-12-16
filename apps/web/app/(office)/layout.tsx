import Link from "next/link";
import { AtSign, Briefcase, ClipboardList, KeyRound, LayoutDashboard, LogOut, Mail, ScrollText, Settings, Users, Inbox, NotebookPen, Library, CalendarClock } from "lucide-react";
import { BusinessSwitcher } from "@/components/office/business-switcher";
import { OrganisationSwitcher } from "@/components/office/organisation-switcher";
import { NavLink } from "@/components/office/nav-link";
import { requireOffice } from "@/lib/context";
import { ROLES } from "@doage/core";
import { signOut } from "../(auth)/login/actions";
import { selectBusiness, selectOrganisation } from "./actions";

export default async function OfficeLayout({ children }: { children: React.ReactNode }) {
  const office = await requireOffice();

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
      <aside className="hidden flex-col bg-navy-900 px-4 py-6 lg:flex">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/doage-logo-horizontal-on-dark.svg" alt="DOAGE Executive Office" className="mb-8 h-10 w-auto self-start px-2" />
        <nav className="flex flex-1 flex-col gap-1" aria-label="Main">
          <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-gold-400">Executive Office</p>
          <NavLink href="/today"><LayoutDashboard size={16} /> Today</NavLink>
          <NavLink href="/office"><NotebookPen size={16} /> My office</NavLink>
          <NavLink href="/agenda"><ClipboardList size={16} /> Agenda</NavLink>
          <NavLink href="/matters"><Inbox size={16} /> Pending matters</NavLink>
          <NavLink href="/mail"><Mail size={16} /> Mail</NavLink>
          <NavLink href="/booking"><CalendarClock size={16} /> Booking</NavLink>
          <p className="px-3 pb-1 pt-5 text-[11px] font-medium uppercase tracking-[0.14em] text-gold-400">Business Portfolio Office</p>
          <NavLink href="/portfolio"><Briefcase size={16} /> Portfolio</NavLink>
          {office.businesses.map((b) => (
            <NavLink key={b.id} href={`/businesses/${b.slug}`}><span className="ml-7 truncate">{b.name}</span></NavLink>
          ))}
          <p className="px-3 pb-1 pt-5 text-[11px] font-medium uppercase tracking-[0.14em] text-gold-400">Knowledge Centre</p>
          <NavLink href="/knowledge"><Library size={16} /> Documents and knowledge</NavLink>
          <p className="px-3 pb-1 pt-5 text-[11px] font-medium uppercase tracking-[0.14em] text-gold-400">Administration</p>
          {office.can("members.manage") ? <NavLink href="/settings/team"><Users size={16} /> Team and access</NavLink> : null}
          <NavLink href="/settings/mail"><AtSign size={16} /> Mail accounts</NavLink>
          <NavLink href="/settings/organisation"><Settings size={16} /> Organisation</NavLink>
          <NavLink href="/settings/security"><KeyRound size={16} /> Security</NavLink>
          {office.can("audit.read") ? <NavLink href="/settings/audit"><ScrollText size={16} /> Audit log</NavLink> : null}
        </nav>
        <div className="mt-6 border-t border-navy-800 px-3 pt-4">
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
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-4 py-3 lg:px-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/doage-logo-horizontal-on-light.svg" alt="DOAGE Executive Office" className="h-8 lg:hidden" />
          <BusinessSwitcher businesses={office.businesses} selected={office.selectedBusiness?.slug ?? null} action={selectBusiness} />
          <nav className="flex gap-3 text-sm lg:hidden" aria-label="Mobile">
            <Link href="/today">Today</Link>
            <Link href="/office">Office</Link>
            <Link href="/agenda">Agenda</Link>
            <Link href="/matters">Matters</Link>
            <Link href="/mail">Mail</Link>
            <Link href="/booking">Booking</Link>
            <Link href="/portfolio">Portfolio</Link>
            <Link href="/knowledge">Knowledge</Link>
            <Link href="/settings/organisation">Settings</Link>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
