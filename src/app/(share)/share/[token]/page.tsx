import { getDb } from "@/db";
import { runWithTenant } from "@/db/tenant";
import { loadShareData, recordShareView, signatureIntact } from "@/db/client-share";
import { ShareDocument } from "@/components/share/share-document";
import { normalizeScopes, sharePayload, shareStrings, type SharePayload, type ShareLang } from "@/lib/client-share";
import { checkRate, RATE_RULES } from "@/lib/rate-limit";
import { pinPassed, resolveShare, visitorIp } from "./access";
import { PinGate, SignForm } from "./share-forms";

export const dynamic = "force-dynamic";

/**
 * The public care summary (Dec 16, 2026). Before the PIN the page shows only the agency's name and
 * the PIN box: nothing about the client. After it, the document is read live from the record in the
 * link's sections and language, unless it was signed, in which case the signed copy is shown.
 */
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await resolveShare(token);
  const lang: ShareLang = found?.link.language === "so" ? "so" : "en";
  const t = shareStrings(lang);

  const masthead = (agency: string | null) => (
    <header lang={lang} className="mb-6 text-center">
      {agency ? <p className="shr-kicker">{agency}</p> : null}
      <p className="shr-title" style={{ fontSize: "1.375rem" }}>{t.secure}</p>
    </header>
  );

  if (!found || found.state === "revoked" || found.state === "expired") {
    return <div className="shr-card">{masthead(found?.agency ?? null)}<p lang={lang} className="shr-p text-center" style={{ margin: "0 auto" }}>{t.gone}</p></div>;
  }
  const { link, agency } = found;
  const db = await getDb();
  const { ip, hash } = await visitorIp();

  if (!(await pinPassed(link))) {
    // One "opened" row per visit, rate-limited so a reload loop cannot fill the log.
    if ((await checkRate(RATE_RULES.shareIp, ip)).ok) await runWithTenant(link.organizationId, () => recordShareView(db, link, "opened", { ipHash: hash }));
    return (
      <div className="shr-card">
        {masthead(agency)}
        {found.state === "locked"
          ? <p lang={lang} className="shr-err text-center">{t.lockedOut(new Intl.DateTimeFormat(lang === "so" ? "so-SO" : "en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }).format(link.lockedUntil!))}</p>
          : <PinGate token={token} lang={lang} />}
      </div>
    );
  }

  const scopes = normalizeScopes(link.scopes);
  let payload: SharePayload | null = null;
  if (link.signedAt && link.signedPayload && signatureIntact(link)) {
    payload = link.signedPayload as unknown as SharePayload;
  } else {
    const data = await runWithTenant(link.organizationId, () => loadShareData(db, link.personId));
    if (data) payload = sharePayload(data, scopes, lang, { role: link.recipientRole === "legal_guardian" ? "legal_guardian" : "case_manager", name: link.recipientName });
  }
  if (!payload) return <div className="shr-card">{masthead(agency)}<p className="shr-p text-center">{t.gone}</p></div>;

  return (
    <div className="shr-card">
      <ShareDocument
        payload={payload}
        signed={link.signedAt && link.signedByName && link.signedDigest ? { name: link.signedByName, at: link.signedAt.toISOString(), digest: link.signedDigest } : null}
        signSlot={<SignForm token={token} lang={lang} />}
        actions={scopes.notes ? <a className="shr-btn shr-btn-quiet mt-4" href={`/share/${token}/notes.pdf`} lang={lang}>{t.download}</a> : null}
      />
      {link.signedAt ? <p lang={lang} className="shr-sub text-center">{t.thanks}</p> : null}
    </div>
  );
}
