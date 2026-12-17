"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MobileLink, MobileSection } from "./mobile-nav";

function isActive(path: string, href: string) {
  return path === href || (href !== "/today" && path.startsWith(`${href}/`));
}

function Item({ link, path }: { link: MobileLink; path: string }) {
  const active = isActive(path, link.href);
  return (
    <Link
      href={link.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
        active ? "bg-navy-800 text-ivory-50" : "text-muted-dark hover:bg-navy-800/60 hover:text-ivory-100",
      )}
    >
      <span className={active ? "text-gold-400" : ""}>{link.icon ?? <span className="block size-4" />}</span>
      <span className={cn("flex-1 truncate", link.locked && "opacity-60")}>{link.label}</span>
      {link.locked ? <Lock size={13} className="text-muted-dark" aria-label="Ask for access" /> : null}
      {link.badge ? <span className="rounded-full bg-gold-500 px-2 text-[11px] font-semibold leading-5 text-navy-950">{link.badge}</span> : null}
    </Link>
  );
}

/** The desktop sidebar: the everyday places up top, the rest folded away until needed. */
export function SideNav({ sections }: { sections: MobileSection[] }) {
  const path = usePathname();
  return (
    <nav className="flex flex-1 flex-col gap-5" aria-label="Main">
      {sections.map((s) => {
        const links = s.links.map((l) => <Item key={l.href} link={l} path={path} />);
        if (!s.folded) {
          return (
            <div key={s.title} className="flex flex-col gap-0.5">
              {s.title ? <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-gold-400">{s.title}</p> : null}
              {links}
            </div>
          );
        }
        const open = s.links.some((l) => isActive(path, l.href));
        return (
          <details key={`${s.title}-${open}`} open={open} className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 pb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-gold-400 [&::-webkit-details-marker]:hidden">
              <ChevronRight size={12} className="transition-transform group-open:rotate-90" />
              {s.title}
            </summary>
            <div className="flex flex-col gap-0.5">{links}</div>
          </details>
        );
      })}
    </nav>
  );
}
