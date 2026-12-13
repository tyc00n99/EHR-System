import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored pdf.js worker (minified third-party code).
    "public/pdf.worker.min.mjs",
    // The marketing site's vendored design-taste kit (never edited; see AGENTS.md).
    "public/site/assets/**",
    // The native Expo caregiver app type-checks on its own (cd apps/mobile && npm run typecheck).
    "apps/**",
  ]),
]);

export default eslintConfig;
