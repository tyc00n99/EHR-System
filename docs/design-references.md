# Design & Agent Skill References

Notes and workspace integrations distilled from the external component libraries, UI studies, and agent skill repositories reviewed before making UI/UX changes on `dev`.

---

## 1. Scrolltide Components (`https://www.scrolltide.co/components`)

- **What it is:** A paid library of **146 interactive React component prompts and source files** (plus full UI screens, sections, and shader backgrounds).
- **Categories (146 total):** Card (`64`), 3D (`27`), Button (`20`), Input (`10`), Background (`10`), Navigation (`6`), Text (`5`), Loader (`4`).
- **Typical stack:** React, Tailwind CSS, Framer Motion, Vite / Next.js App Router (plus raymarched/shader rendering on 3D & background items).
- **Pricing & access:** Monthly (`$39`, 10 premium templates/week cap; core library only), Yearly (`$144/yr`), Lifetime (`$299` one-time). 3D items, UI screens, shaders, and MCP require Yearly or Lifetime. Licensed for personal and client projects (no reselling).
- **MCP / CLI / Skill:**
  - **Hosted MCP (Yearly & Lifetime only):** `https://www.scrolltide.co/api/mcp` (read-only, capped at 40 items/24h).
  - **No free CLI or open-source skill** on the site.
- **How it applies to EVVora:**
  - **Good tactical inspiration (use sparingly, matching EVVora's calm clinical aesthetic):**
    - *Slide to Confirm* for irreversible clinical/billing actions (e.g., submitting 837P claims or voiding verified EVV visits).
    - *Send Halo* micro-interaction for the AI assistant composer in `src/components/assistant/`.
    - *Pour* / *Glass Tabs* / *Morph Navbar* restraint-adapted for filter bars and compact navigation states.
    - *Toast Stack* for stacked background job or EVV sync notifications.
  - **Avoid in EHR:** Novelty/gamified 3D widgets (googly-eye buttons, clay mascots, paper-crumple gimmicks) and heavy WebGL backgrounds on clinical surfaces.

---

## 2. Keyline Icons (`https://keylineicons.com`)

- **What it is:** Free, open-source (**MIT license**) icon system (`github.com/keyline-icons/keyline-icons`) with **2,429 icons** on a strict **24×24 grid** (`2px` keylines).
- **Styles & corners:** 4 styles (`stroke`, `two-tone`, `duotone`, `fill`) × 2 corner treatments (`rounded`, `sharp`) = **19,432 SVGs**, plus `162` square/circle container variants. Designed so switching styles/corners causes zero layout shift.
- **Configured in this repo:**
  - Added `@keyline` registry (`https://keylineicons.com/r/{name}.json`) to `components.json`.
  - Installed `@keyline-icons/react` in `package.json` alongside existing `lucide-react` and `src/components/icons.tsx` (no breaking changes to existing icons).
- **Usage options:**
  ```tsx
  // Direct React package imports (per style path)
  import { Bell } from "@keyline-icons/react";
  import { Bell as BellTwoTone } from "@keyline-icons/react/two-tone";
  import { Bell as BellFill } from "@keyline-icons/react/fill";
  import { Bell as BellSharpFill } from "@keyline-icons/react/sharp/fill";
  ```
  - **shadcn CLI:** `npx shadcn add @keyline/bell` (or `@keyline/fill/bell`, `@keyline/sharp/fill/bell`) — copies source components into `@/components/icons/`.
  - **Keyline CLI:** `npx @keyline-icons/cli add bell`.
  - **Copy SVG/JSX:** Directly from `keylineicons.com` (`currentColor`-ready).
- **Lucide migration notes:** Built as a drop-in replacement for `lucide-react`:
  - Names like `CheckIcon` match; `Loader2Icon` becomes `LoaderCircleIcon`.
  - `absoluteStrokeWidth` is not supported.

---

## 3. Non-Conversational Agent UI Study (`@rakshaa_t`)

- **Source:** [Raksha T on X (Dec 6, 2026)](https://x.com/rakshaa_t/status/2129582928070144492) — *"/component study for non-conversational ui"* (7 video prototypes + author craft note).
- **Installed workspace skill:** `.agents/skills/non-conversational-ui/SKILL.md`.
- **The 7 component archetypes & EVVora mappings:**
  1. **Smart-default selector + confirm** — pre-picked last/best choice in an inline selector + `Not now` / confirm button → *EVVora: payer/authorization selection, shift assignment*.
  2. **Upcoming event briefing card** — time, attendees, readiness status, `"Read for you"` docs + `Running late` / `Join` → *EVVora: caregiver next-visit hero & care-team shift briefings*.
  3. **Ranked options with pre-selected best pick** — 2–3 concise options with the best choice highlighted → *EVVora: open-shift coverage matching by distance, credentials, and remaining units*.
  4. **Anomaly explanation card + inline chart** — metric + compact bar/trend chart + 1-line cause + investigate/accept actions → *EVVora: EVV variance, missed-visit spikes, or billing/claim anomalies*.
  5. **Actionable batch checklist with quantified impact** — pre-checked items + concrete impact line + `Keep all` / `Apply N` → *EVVora: review-queue batch resolution and credential/compliance triage*.
  6. **Tap-to-reveal sensitive value + countdown timer** — blurred code, remaining-time bar (`4:52 left`), one-tap fill/copy → *EVVora: client signing codes / OTPs on mobile or shared devices*.
  7. **Compact confirmation & background follow-up pill** — single-line confirmation + live dot while agent finishes background work → *EVVora: HHAeXchange / Waystar submission follow-ups*.
- **Craft note:** Raksha flagged in her follow-up reply that rushing caused pill content in the final clip to sit slightly off-center (*"slow down because speed trades off with quality"*). The workspace skill enforces optical centering and `prefers-reduced-motion` checks before shipping.

---

## 4. Benji Taylor — Stageshow (`https://github.com/benjitaylor/skills`)

- **Installed workspace skill:** `.agents/skills/stageshow/SKILL.md` (with kit examples and verification tools).
- **What it provides:** Composition/motion rules, React kit examples (bento grids, feature cards, cursor demos, device pairs, chart scrubbers, stills), and visual self-critique/filming scripts for generating polished product UI illustrations and marketing/onboarding previews.

---

## 5. Vercel Labs Agent Skills (`https://github.com/vercel-labs/agent-skills`)

- **Installed into `.agents/skills/`:**
  - `web-design-guidelines` — 100+ accessibility, focus, form, animation, typography, and UX audit rules.
  - `composition-patterns` — scalable React compound components, state lifting, and avoiding boolean-prop bloat.
  - `react-view-transitions` — React `<ViewTransition>`, `addTransitionType`, and Next.js App Router `transitionTypes` recipes.
  - `writing-guidelines` — clear UI copy, docs voice/tone, typography, and structure rules.
  - `vercel-optimize` — Vercel cost, caching, rendering, and function/egress audits.
  - `deploy-to-vercel` — safe deployment workflows for linked Vercel projects.
- **Intentionally omitted from project `.agents/skills/`:**
  - `react-best-practices` — already mounted globally via `vercel-plugin` (avoiding duplicate skill context).
  - `react-native-skills` — EVVora's `mobile/` app uses Capacitor wrapping the Next.js web app, not React Native / Expo.
  - `vercel-cli-with-tokens` — local development uses interactive `vercel login` / OIDC via `vercel env pull`.
