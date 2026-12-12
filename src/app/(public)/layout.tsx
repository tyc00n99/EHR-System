import Link from "next/link";
import { LegalNav } from "./legal-nav";
import s from "./legal.module.css";

/** Public pages (privacy, terms): no session needed, never behind requireUser(). */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={s.page}>
      <header className={s.header}>
        <div className={s.headerIn}>
          <Link href="/" aria-label="EVVora home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/evvora-wordmark.svg" alt="EVVora" className={s.wordmark} width={76} height={20} />
          </Link>
          <LegalNav />
          <Link href="/login" className={s.signin}>
            Sign in
          </Link>
        </div>
      </header>
      {children}
    </div>
  );
}
