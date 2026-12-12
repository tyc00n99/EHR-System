"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import s from "./legal.module.css";

export type LegalSection = { id: string; title: string; content: React.ReactNode };

export function LegalDocument({
  title,
  updated,
  summary,
  sections,
  companion,
}: {
  title: string;
  updated: string;
  summary: React.ReactNode;
  sections: LegalSection[];
  companion: { href: string; label: string };
}) {
  const [active, setActive] = useState(sections[0]?.id ?? "");

  useEffect(() => {
    const els = sections.map((x) => document.getElementById(x.id)).filter((e): e is HTMLElement => !!e);
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        const first = sections.find((x) => seen.get(x.id));
        if (first) setActive(first.id);
      },
      { rootMargin: "-88px 0px -60% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [sections]);

  function go(e: React.MouseEvent<HTMLAnchorElement>, id: string) {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#${id}`);
    setActive(id);
    (e.currentTarget.closest("details") as HTMLDetailsElement | null)?.removeAttribute("open");
  }

  return (
    <div className={s.wrap}>
      <aside className={s.toc} aria-label="On this page">
        <div className={s.tocLabel}>On this page</div>
        <ol className={s.tocList}>
          {sections.map((x, i) => (
            <li key={x.id}>
              <a href={`#${x.id}`} onClick={(e) => go(e, x.id)} className={`${s.tocLink} ${active === x.id ? s.tocOn : ""}`} aria-current={active === x.id ? "location" : undefined}>
                {i + 1}. {x.title}
              </a>
            </li>
          ))}
        </ol>
      </aside>

      <article className={s.article}>
        <details className={s.jump}>
          <summary>
            Jump to section <span aria-hidden>▾</span>
          </summary>
          <ol>
            {sections.map((x) => (
              <li key={x.id}>
                <a href={`#${x.id}`} onClick={(e) => go(e, x.id)}>
                  {x.title}
                </a>
              </li>
            ))}
          </ol>
        </details>

        <div className={s.kicker}>EVVora Health</div>
        <div className={s.title} role="heading" aria-level={1}>
          {title}
        </div>
        <div className={s.meta}>
          <span>Effective date: {updated}</span>
          <span>Last updated: {updated}</span>
          <button type="button" className={s.print} onClick={() => window.print()}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <path d="M6 14h12v7H6z" />
            </svg>
            Print / Save PDF
          </button>
        </div>

        <div className={s.summary}>
          <div className={s.summaryTitle}>Plain-English summary</div>
          {summary}
        </div>

        {sections.map((x, i) => (
          <section key={x.id} id={x.id} className={s.section} aria-labelledby={`${x.id}-h`}>
            <div id={`${x.id}-h`} className={s.sectionTitle} role="heading" aria-level={2}>
              <span className={s.num}>{i + 1}.</span>
              {x.title}
            </div>
            <div className={s.body}>{x.content}</div>
          </section>
        ))}

        <footer className={s.footer}>
          <span>
            Questions? <a href="mailto:support@evvorahealth.com">support@evvorahealth.com</a>
          </span>
          <Link href={companion.href}>Read our {companion.label} →</Link>
        </footer>
      </article>
    </div>
  );
}
