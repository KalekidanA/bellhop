"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

const items = [
  { href: "/start", label: "Get started", icon: "M5 12l4 4L19 6" },
  { href: "/inbox", label: "Inbox", icon: "M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v6H4z" },
  { href: "/knowledge", label: "Knowledge", icon: "M5 4h10a4 4 0 0 1 4 4v12H9a4 4 0 0 1-4-4zM9 8h6M9 12h6" },
  { href: "/unanswered", label: "Unanswered", icon: "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" },
  { href: "/widget", label: "Widget", icon: "M4 5h16v11H9l-5 4z" },
  { href: "/ai-key", label: "AI Key", icon: "M14 10a4 4 0 1 0-3.5 4L8 16.5V19h2.5v-2H12l1.5-1.5M15 7h.01" },
  { href: "/team", label: "Team", icon: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-6 9a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6m2 3a6 6 0 0 1 3 6" },
  { href: "/billing", label: "Billing", icon: "M3 7h18v10H3zM3 11h18" },
  { href: "/developers", label: "Developers", icon: "M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" },
  { href: "/settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 12h2m12 0h2M12 4v2m0 12v2" },
];

export type NavExtra = { href: string; label: string } | null;
export type NavBadges = Record<string, number>;
const AGENCY_ICON = "M4 20V8l8-4 8 4v12M9 20v-6h6v6";

function NavLinks({ onNavigate, extra, badges }: { onNavigate?: () => void; extra?: NavExtra; badges?: NavBadges }) {
  const pathname = usePathname();
  const all = extra ? [...items.slice(0, -3), { ...extra, icon: AGENCY_ICON }, ...items.slice(-3)] : items;
  return (
    <ul className="space-y-0.5">
      {all.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors ${
                active ? "bg-ink text-paper" : "text-ink/80 hover:bg-line/60"
              }`}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={item.icon} />
              </svg>
              {item.label}
              {!!badges?.[item.href] && (
                <span className="ml-auto rounded-full bg-amber px-1.5 text-xs font-medium text-ink" aria-label={`${badges[item.href]} waiting`}>
                  {badges[item.href]}
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function SideNav({ extra, badges }: { extra?: NavExtra; badges?: NavBadges }) {
  return (
    <nav aria-label="Main" className="hidden md:block">
      <NavLinks extra={extra} badges={badges} />
    </nav>
  );
}

export function MobileNav({ extra, badges }: { extra?: NavExtra; badges?: NavBadges }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="md:hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="mobile-nav"
        className="rounded-md border border-line px-3 py-1.5 text-sm"
      >
        {open ? "Close" : "Menu"}
      </button>
      {open && (
        <nav id="mobile-nav" aria-label="Main" className="absolute inset-x-0 top-14 z-20 border-b border-line bg-paper p-3">
          <NavLinks onNavigate={() => setOpen(false)} extra={extra} badges={badges} />
        </nav>
      )}
    </div>
  );
}
