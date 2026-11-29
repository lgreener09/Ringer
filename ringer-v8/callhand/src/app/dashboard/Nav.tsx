"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./ui";

interface Item {
  href: string;
  label: string;
  icon: string;
  count?: number;
  alert?: boolean;
}

export default function Nav({ callbacks, emails }: { callbacks: number; emails: number }) {
  const path = usePathname();
  const isActive = (href: string) => (href === "/dashboard" ? path === "/dashboard" : path.startsWith(href));

  const groups: { title: string; items: Item[] }[] = [
    {
      title: "Work",
      items: [
        { href: "/dashboard", label: "Overview", icon: "home" },
        { href: "/dashboard/jobs", label: "Jobs", icon: "jobs", count: callbacks || undefined, alert: callbacks > 0 },
        { href: "/dashboard/calls", label: "Calls", icon: "phone" },
        { href: "/dashboard/inbox", label: "Inbox", icon: "mail", count: emails || undefined, alert: emails > 0 },
        { href: "/dashboard/customers", label: "Customers", icon: "users" },
      ],
    },
    {
      title: "Shop",
      items: [
        { href: "/dashboard/profile", label: "Shop profile", icon: "file" },
        { href: "/dashboard/crew", label: "Crew", icon: "truck" },
        { href: "/dashboard/settings", label: "Settings", icon: "gear" },
        { href: "/dashboard/billing", label: "Plan & billing", icon: "card" },
        { href: "/dashboard/help", label: "Help", icon: "help" },
      ],
    },
  ];

  return (
    <nav aria-label="Dashboard">
      <ul className="nav-list">
        {groups.map((g) => (
          <li key={g.title} style={{ display: "contents" }}>
            <span className="nav-group">{g.title}</span>
            {g.items.map((it) => (
              <Link key={it.href} href={it.href} className="nav-link" aria-current={isActive(it.href) ? "page" : undefined}>
                <Icon name={it.icon} />
                {it.label}
                {it.count !== undefined && (
                  <span className={`nav-count${it.alert ? " alert" : ""}`} aria-label={`${it.count} need attention`}>
                    {it.count}
                  </span>
                )}
              </Link>
            ))}
          </li>
        ))}
      </ul>
    </nav>
  );
}
