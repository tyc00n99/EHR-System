import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import { PDFDocument } from "pdf-lib";
import { getOrganization } from "@/db/queries";
import { agencyAddressLine, payrollPdfContext, payrollSigner } from "@/db/payroll-queries";
import type { CurrentUser } from "./auth";
import type { PayPeriod } from "./pay-period";
import { PayStubPdf, PayrollRegisterPdf, type Letterhead } from "./payroll-pdf";
import { buildRegister, buildStub } from "./payroll-register";
import { registerPdfFonts } from "./pdf-fonts";
import { logPhiAccess } from "./phi-log";

/**
 * The payroll PDFs (Dec 14, 2026). Anyone who may see pay (`view_pay`) gets every column; a reviewer
 * without it (`review`) gets hours only: no rate, regular or overtime amounts, gross pay or deferred
 * amounts. Nobody else may download them.
 */
export const mayDownloadPayroll = (user: CurrentUser) => user.abilities.includes("view_pay") || user.abilities.includes("review");

const pdf = (buffer: Uint8Array, name: string) =>
  new Response(new Uint8Array(buffer), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store" } });

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function letterhead(period: PayPeriod): Promise<Letterhead> {
  const org = await getOrganization();
  return { agency: org.name, address: agencyAddressLine(org), periodLabel: period.label };
}

export async function payrollRegisterResponse(user: CurrentUser, period: PayPeriod) {
  const showPay = user.abilities.includes("view_pay");
  const [head, ctx] = await Promise.all([letterhead(period), payrollPdfContext(period)]);
  const m = buildRegister({ rows: ctx.rows, periodStart: period.startDate, batch: ctx.batch, pushes: ctx.pushes, extras: ctx.extras });
  const signer = m.stamp ? await payrollSigner(m.stamp.userId) : null;
  registerPdfFonts();
  const buffer = await renderToBuffer(PayrollRegisterPdf({ head, m, signer, showPay }));
  await logPhiAccess(user.id, "export", "payroll", null, { report: "payroll_register", format: "pdf", from: period.startDate, caregivers: m.earnings.length, state: m.state, pay: showPay });
  return pdf(buffer, `payroll-register-${period.startDate}.pdf`);
}

/** One Pay Stub per caregiver asked for, each numbered on its own, joined into one file. */
export async function payStubResponse(user: CurrentUser, period: PayPeriod, staffIds: string[]) {
  const showPay = user.abilities.includes("view_pay");
  const only = new Set(staffIds);
  const [head, ctx] = await Promise.all([letterhead(period), payrollPdfContext(period)]);
  const rows = ctx.rows.filter((r) => only.size === 0 || only.has(r.staffId));
  if (!rows.length) return new Response("No shifts for those caregivers in this pay period.", { status: 404 });
  registerPdfFonts();
  const signers = new Map<string, Awaited<ReturnType<typeof payrollSigner>>>();
  const parts: Uint8Array[] = [];
  for (const row of rows) {
    const m = buildStub({ row, periodStart: period.startDate, batch: ctx.batch, pushes: ctx.pushes, extras: ctx.extras });
    const uid = m.stamp?.userId ?? null;
    if (uid && !signers.has(uid)) signers.set(uid, await payrollSigner(uid));
    parts.push(await renderToBuffer(PayStubPdf({ head, row, m, signer: uid ? signers.get(uid) ?? null : null, showPay })));
  }
  let buffer: Uint8Array = parts[0];
  if (parts.length > 1) {
    const out = await PDFDocument.create();
    for (const p of parts) {
      const doc = await PDFDocument.load(p);
      for (const pg of await out.copyPages(doc, doc.getPageIndices())) out.addPage(pg);
    }
    out.setTitle(`Pay Stubs, ${period.label}`); out.setAuthor(head.agency); out.setProducer("EVVora"); out.setCreator("EVVora");
    buffer = await out.save();
  }
  await logPhiAccess(user.id, "export", "payroll", null, { report: "pay_stubs", format: "pdf", from: period.startDate, caregivers: rows.length, pay: showPay });
  return pdf(buffer, rows.length === 1 ? `pay-stub-${period.startDate}-${slug(rows[0].name)}.pdf` : `pay-stubs-${period.startDate}.pdf`);
}
