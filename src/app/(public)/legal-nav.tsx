"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import s from "./legal.module.css";

const LINKS = [
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Service" },
];

export function LegalNav() {
  const path = usePathname();
  return (
    <nav aria-label="Legal documents" className={s.seg}>
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} aria-current={path === l.href ? "page" : undefined} className={`${s.segLink} ${path === l.href ? s.segOn : ""}`}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
