"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Lock, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type MobileLink = { href: string; label: string; icon?: ReactNode; badge?: number; locked?: boolean };
export type MobileSection = { title: string; links: MobileLink[]; folded?: boolean };

function isActive(path: string, href: string) {
  return path === href || (href !== "/today" && path.startsWith(`${href}/`));
}

/**
 * The phone navigation: a bottom tab bar with the four places used most, and a "More" sheet with
 * everything else. Hidden from large screens, which use the sidebar.
 */
export function MobileNav({ tabs, sections, more, account }: {
  tabs: MobileLink[];
  sections: MobileSection[];
  more: ReactNode;
  account: ReactNode;
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const inTabs = tabs.some((t) => isActive(path, t.href));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open]);

  return (
    <>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        <ul className="mx-auto grid max-w-lg grid-cols-5">
          {tabs.map((t) => {
            const active = isActive(path, t.href);
            return (
              <li key={t.href}>
                <Link
                  href={t.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium",
                    active ? "text-navy-900" : "text-muted",
                  )}
                >
                  {active ? <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-gold-500" /> : null}
                  <span className="relative">
                    {t.icon}
                    {t.badge ? (
                      <span className="absolute -right-2.5 -top-1.5 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] font-semibold leading-4 text-white">
                        {t.badge > 99 ? "99+" : t.badge}
                      </span>
                    ) : null}
                  </span>
                  {t.label}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-expanded={open}
              aria-controls="mobile-more"
              className={cn(
                "relative flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-medium",
                !inTabs ? "text-navy-900" : "text-muted",
              )}
            >
              {!inTabs ? <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-gold-500" /> : null}
              {more}
              More
            </button>
          </li>
        </ul>
      </nav>

      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="All sections" id="mobile-more">
          <button type="button" aria-label="Close" className="absolute inset-0 bg-navy-950/50" onClick={() => setOpen(false)} />
          <div className="absolute inset-x-0 bottom-0 flex max-h-[88vh] flex-col rounded-t-2xl bg-navy-900 text-ivory-100 shadow-2xl">
            <div className="flex items-center justify-between px-5 pb-2 pt-4">
              <span className="mx-auto h-1 w-10 rounded-full bg-navy-700" aria-hidden />
            </div>
            <div className="flex items-center justify-between px-5 pb-3">
              <p className="font-display text-2xl font-semibold">Executive Office</p>
              <button type="button" onClick={() => setOpen(false)} className="grid size-10 place-items-center rounded-full bg-navy-800" aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
              {sections.map((s) => (
                <section key={s.title || "main"} className="mb-4">
                  {s.title ? <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-gold-400">{s.title}</p> : null}
                  <ul className="overflow-hidden rounded-xl bg-navy-800/60">
                    {s.links.map((l) => {
                      const active = isActive(path, l.href);
                      return (
                        <li key={l.href} className="border-b border-navy-800 last:border-0">
                          <Link
                            href={l.href}
                            onClick={() => setOpen(false)}
                            aria-current={active ? "page" : undefined}
                            className={cn("flex min-h-12 items-center gap-3 px-4 text-[15px]", active ? "bg-navy-700 text-ivory-50" : "text-ivory-100")}
                          >
                            <span className="text-gold-400">{l.icon}</span>
                            <span className={cn("flex-1 truncate", l.locked && "opacity-60")}>{l.label}</span>
                            {l.locked ? <Lock size={14} className="text-muted-dark" aria-label="Ask for access" /> : null}
                            {l.badge ? <span className="rounded-full bg-danger px-2 text-xs font-semibold leading-5 text-white">{l.badge}</span> : null}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
              <div className="rounded-xl bg-navy-800/60 px-4 py-3">{account}</div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
