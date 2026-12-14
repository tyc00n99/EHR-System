/**
 * Every route that can draw a PDF must have the font files traced into its serverless bundle
 * (next.config.ts `outputFileTracingIncludes`), or it crashes on Vercel with a missing-file error
 * while working perfectly in `next dev`. This walks the real import graph from every route.ts and
 * page.tsx under src/app, finds the ones that reach @react-pdf/renderer or registerPdfFonts, and
 * checks each against the config with the same matcher and options Next's build uses.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import nextConfig from "../../../next.config";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");
const APP = path.join(SRC, "app");
const FONTS = "./src/fonts/**/*";
const require = createRequire(import.meta.url);
// Next's own picomatch, with the options collect-build-traces.js passes.
const picomatch = require("next/dist/compiled/picomatch") as (glob: string, opts: object) => (s: string) => boolean;

const IMPORT = /(?:import|export)\s[^'"`;]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g;
const EXTS = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"];

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const e of EXTS) { const f = base + e; if (fs.existsSync(f) && fs.statSync(f).isFile()) return f; }
  return null;
}

const importsCache = new Map<string, { local: string[]; pdf: boolean }>();
function importsOf(file: string) {
  let hit = importsCache.get(file);
  if (!hit) {
    const text = fs.readFileSync(file, "utf8");
    const local: string[] = [];
    let pdf = /\bregisterPdfFonts\s*\(/.test(text);
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (spec === "@react-pdf/renderer" || spec.startsWith("@react-pdf/")) pdf = true;
      const r = resolve(file, spec);
      if (r) local.push(r);
    }
    hit = { local, pdf };
    importsCache.set(file, hit);
  }
  return hit;
}

/** True when anything reachable from `entry` imports @react-pdf or calls registerPdfFonts. */
function drawsPdf(entry: string): boolean {
  const seen = new Set<string>([entry]);
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    const { local, pdf } = importsOf(f);
    if (pdf) return true;
    for (const n of local) if (!seen.has(n)) { seen.add(n); stack.push(n); }
  }
  return false;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** app/(app)/clients/[id]/notes.pdf/route.ts -> /clients/[id]/notes.pdf, as normalizeAppPath does. */
function routeOf(file: string): string {
  const segs = path.relative(APP, path.dirname(file)).split(path.sep).filter((s) => s && !(s.startsWith("(") && s.endsWith(")")) && !s.startsWith("@"));
  return "/" + segs.join("/");
}

const includes = (nextConfig.outputFileTracingIncludes ?? {}) as Record<string, string[]>;
function covered(route: string): boolean {
  return Object.entries(includes).some(([glob, files]) => files.includes(FONTS) && picomatch(glob, { dot: true, contains: true })(route));
}

const files = walk(APP).filter((f) => /\.(ts|tsx)$/.test(f));
const entries = files.filter((f) => /^(route|page)\.tsx?$/.test(path.basename(f)));
const pdfEntries = entries.filter(drawsPdf).map((f) => ({ file: path.relative(ROOT, f), route: routeOf(f) }));

test("the scanner still finds the PDF routes it knows about", () => {
  const routes = new Set(pdfEntries.map((e) => e.route));
  for (const r of ["/clients/[id]/notes.pdf", "/visits/[id]/note.pdf", "/reports/payroll.pdf", "/clients/[id]/audit-packet.pdf", "/clients/[id]/agreements/[agreementId]/renewal.pdf", "/clients/[id]/progress-review.pdf", "/staff/[id]/pay-stub.pdf"]) {
    assert.ok(routes.has(r), `expected ${r} to be detected as drawing a PDF`);
  }
});

test("every route or page that can draw a PDF traces the font files", () => {
  const missing = pdfEntries.filter((e) => !covered(e.route));
  assert.deepEqual(missing, [], `add these routes' area to PDF_ROUTE_GLOBS in next.config.ts:\n${missing.map((m) => `  ${m.route}  (${m.file})`).join("\n")}`);
});

test("every file under src/app that calls registerPdfFonts sits in a covered route", () => {
  const callers = files.filter((f) => /\bregisterPdfFonts\s*\(/.test(fs.readFileSync(f, "utf8")));
  assert.ok(callers.length > 0, "registerPdfFonts callers found");
  const missing = callers.map((f) => ({ file: path.relative(ROOT, f), route: routeOf(f) })).filter((c) => !covered(c.route));
  assert.deepEqual(missing, []);
});

test("the include globs match the routes they are meant to, and nothing at the root", () => {
  for (const r of ["/clients/[id]/notes.pdf", "/clients/[id]/agreements/[agreementId]/renewal.pdf", "/reports/payroll/stubs.pdf", "/visits/[id]/note.pdf", "/incidents/[id]/report.pdf", "/billing/denials/[id]/appeal"]) {
    assert.ok(covered(r), `${r} is covered`);
  }
  assert.ok(!covered("/"), "the home page does not carry the fonts");
  assert.ok(!covered("/login"), "public pages do not carry the fonts");
});
