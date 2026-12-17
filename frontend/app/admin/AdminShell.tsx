"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import styles from "./admin.module.css";

const navigation: ReadonlyArray<{ label: string; href?: string }> = [
  { label: "Dashboard", href: "/admin" },
  { label: "Teachers", href: "/admin/teachers" },
  { label: "Students", href: "/admin/students" },
  { label: "Tests & Results", href: "/admin/tests" },
  { label: "Textbooks", href: "/admin/textbooks" },
  { label: "AI Usage", href: "/admin/ai-usage" },
];

export function AdminShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const pathname = usePathname();

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link className="brand" href="/admin" aria-label="Lotus Smart Study dashboard">
          <Image src="/lotus_logo_new.png" alt="Lotus Smart Study" width={150} height={100} className="brand-logo" priority />
        </Link>
        <div className="account-menu">
          <span className="account-avatar" aria-hidden="true">{user?.name.charAt(0).toUpperCase()}</span>
          <span className="account-copy">
            <strong>{user?.name}</strong>
            <small>Super Admin</small>
          </span>
        </div>
      </header>
      <nav className={`nav-tabs ${styles.sidebar}`} aria-label="Super Admin workspace">
        <p className="nav-label">Platform</p>
        {navigation.map(({ label, href }) => {
          if (!href) {
            return (
              <span className={styles.plannedNav} key={label}>
                {label}<small>Planned</small>
              </span>
            );
          }
          const active = pathname === href || (href !== "/admin" && pathname.startsWith(`${href}/`));
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined} className={active ? "active" : undefined}>
              {label}
            </Link>
          );
        })}
        <button type="button" className={`link-button ${styles.logout}`} onClick={() => void logout()}>Log out</button>
      </nav>
      <main className="page">{children}</main>
    </div>
  );
}
