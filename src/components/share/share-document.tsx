import type { ReactNode } from "react";
import { GOAL_WINDOW_DAYS, shareDate, shareStrings, type SharePayload } from "@/lib/client-share";

/**
 * The care summary as the recipient reads it. One component draws the coordinator's live preview
 * and the public page, so the two can never disagree. No hooks: it renders on either side.
 *
 * `pin` is only set after the coordinator presses Reveal; otherwise the PIN line says how the
 * recipient is verified without showing it. `signSlot` is where the public page puts its form.
 */
export function ShareDocument({ payload, pin, signed, signSlot, actions }: {
  payload: SharePayload;
  pin?: string | null;
  signed?: { name: string; at: string; digest: string } | null;
  signSlot?: ReactNode;
  actions?: ReactNode;
}) {
  const t = shareStrings(payload.lang);
  const date = (iso: string) => shareDate(iso, payload.lang);
  const num = (n: number) => new Intl.NumberFormat(payload.lang === "so" ? "so-SO" : "en-US").format(n);
  const hasBody = payload.units || payload.goals || payload.notes || payload.signOff;
  return (
    <article lang={payload.lang === "so" ? "so" : "en"} className="shr-doc">
      <header className="shr-mast">
        <p className="shr-kicker">{payload.agency}</p>
        <h1 className="shr-title">{t.title}: {payload.client.name}</h1>
        <dl className="shr-meta">
          <div><dt>{t.preparedFor}</dt><dd>{payload.recipient.name}, {t.role[payload.recipient.role]}</dd></div>
          <div><dt>{t.preparedOn}</dt><dd className="shr-num">{date(payload.preparedOn)}</dd></div>
        </dl>
        <p className="shr-pin">{pin ? t.pinShown(pin) : t.pinHidden}</p>
        {t.englishNote ? <p className="shr-note">{t.englishNote}</p> : null}
      </header>

      {payload.units ? (
        <section className="shr-sec" aria-labelledby="shr-units">
          <div role="heading" aria-level={2} id="shr-units" className="shr-h">{t.units}</div>
          {payload.units.length === 0 ? <p className="shr-empty">{t.noUnits}</p> : (
            <ul className="shr-list">
              {payload.units.map((u, i) => (
                <li key={`${u.code}-${i}`} className="shr-unit">
                  <div className="shr-row">
                    <span className="shr-strong">{u.service}</span>
                    <span className="shr-code">{u.code}</span>
                  </div>
                  <div className="shr-bar" aria-hidden><span style={{ transform: `scaleX(${Math.min(1, u.pctUsed / 100)})` }} data-tone={u.runsOutOn ? "warn" : "ok"} /></div>
                  <dl className="shr-figs">
                    <div><dt>{t.authorized}</dt><dd className="shr-num">{num(u.authorized)}</dd></div>
                    <div><dt>{t.used}</dt><dd className="shr-num">{num(u.used)} ({u.pctUsed}%)</dd></div>
                    <div><dt>{t.left}</dt><dd className="shr-num">{num(u.left)} (~{num(Math.round(u.left / 4))} {t.hours})</dd></div>
                    <div><dt>{t.through}</dt><dd className="shr-num">{date(u.endDate)}</dd></div>
                  </dl>
                  <p className={u.runsOutOn ? "shr-pace shr-warn" : "shr-pace"}>{u.runsOutOn ? `${t.runsOut} ${date(u.runsOutOn)}.` : `${t.onPace}.`}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {payload.goals ? (
        <section className="shr-sec" aria-labelledby="shr-goals">
          <div role="heading" aria-level={2} id="shr-goals" className="shr-h">{t.goals}</div>
          {payload.goals.length === 0 ? <p className="shr-empty">{t.noGoals}</p> : (
            <ol className="shr-list">
              {payload.goals.map((g, i) => (
                <li key={`${g.title}-${i}`} className="shr-goal">
                  <div className="shr-row">
                    <span className="shr-strong">{g.title}</span>
                    <span className="shr-tag" data-met={g.status === "met" || undefined}>{t.goalStatus[g.status]}</span>
                  </div>
                  {g.yesPct === null ? <p className="shr-sub">{t.noAnswers}</p> : (
                    <>
                      <div className="shr-bar" aria-hidden><span style={{ transform: `scaleX(${g.yesPct / 100})` }} data-tone="ok" /></div>
                      <p className="shr-sub"><span className="shr-num">{g.yesPct}%</span> {t.yesShare(GOAL_WINDOW_DAYS).toLowerCase()} <span className="shr-num">({num(g.answers)})</span></p>
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}

      {payload.notes ? (
        <section className="shr-sec" aria-labelledby="shr-notes">
          <div role="heading" aria-level={2} id="shr-notes" className="shr-h">{t.notes}</div>
          <p className="shr-p">{t.notesLine(payload.notes.total, date(payload.notes.from), date(payload.notes.to))}</p>
          <dl className="shr-figs shr-figs-2">
            <div><dt>{t.signedByClient}</dt><dd className="shr-num">{num(payload.notes.signed)} / {num(payload.notes.total)}</dd></div>
            <div><dt>{t.verified}</dt><dd className="shr-num">{payload.notes.total ? Math.round((payload.notes.verified / payload.notes.total) * 100) : 0}%</dd></div>
          </dl>
          {actions}
        </section>
      ) : actions ? <div className="shr-sec">{actions}</div> : null}

      {payload.signOff ? (
        <section className="shr-sec" aria-labelledby="shr-sign">
          <div role="heading" aria-level={2} id="shr-sign" className="shr-h">{t.signOff}</div>
          {signed ? (
            <div className="shr-signed">
              <p className="shr-sigline">{signed.name}</p>
              <p className="shr-sub">{t.signedBy(signed.name, date(signed.at))}</p>
              <p className="shr-digest" title="SHA-256">{signed.digest.slice(0, 16)}</p>
            </div>
          ) : (
            <>
              <p className="shr-p">{t.signIntro}</p>
              {signSlot ?? <div className="shr-sigbox" aria-hidden><span>{t.yourName}</span><span className="shr-fakebtn">{t.approve}</span></div>}
            </>
          )}
        </section>
      ) : null}

      {!hasBody ? <p className="shr-empty">—</p> : null}
      <footer className="shr-foot">{t.footer(payload.agency)}</footer>
    </article>
  );
}
