# Claude Code Prompt — EVVora AI Agent 2.0 Upgrade (`7.1 → 9.5 / 10`)

First open and inspect all design reference files in `docs/design-refs/agent-2/`:
- `evvora-agent2-01-home.png` (Live Morning Briefing, pulse pills & `@` / `/` autocomplete)
- `evvora-agent2-02-shift-card.png` (Tool trace chips & 1-click Open Shift Cover card)
- `evvora-agent2-03-billing-cards.png` (Waystar 835 Denial stage card & Return Held Note card)
- `evvora-agent2-04-ops-evv.png` (Live Central clock, EVV geofence pulse & Bulk Signing PINs card)
- `evvora-chat-composer-mid.png` & `evvora-chat-composer-bottom.png` (Grounded flex-dock composer with 44px top fade + smart `↓` button so long responses never bleed behind/beneath the input bar)
- `evvora-agent-2-slides.html`

Match the exact typography, layout, card chrome, and human-in-the-loop lock footers shown in the references.

## Existing Files to Upgrade (Verify Exact Paths First)
- `src/lib/ai/assistant/run.ts` (`runAssistant`)
- `src/lib/ai/assistant/tools.ts` (`toolsFor`, `runTool`, `describeContext`, `proposeDraft`)
- `src/lib/ai/assistant/types.ts` (`AssistantEvent`, `AssistantDraft`, `AssistantContext`, `AssistantSource`)
- `src/lib/ai/assistant/models.ts` (`ASSISTANT_MODELS`, `DEFAULT_ASSISTANT_MODEL`)
- `src/app/(app)/assistant/actions.ts` (`saveDraftToDocuments`)
- `src/components/assistant/assistant-chat.tsx` (`AssistantChat`) & `src/components/assistant/assistant-panel.tsx` (`HomeAssistant`)
- `src/lib/client-code.ts` (`issueClientCode`)

---

## Requirements

### 1. Grounded Chat Composer Dock & Live Home Briefing (`assistant-panel.tsx` & `assistant-chat.tsx`)
- **Fix composer overlap bug permanently:** Refactor the chat shell to a viewport-locked flex column (`h-dvh flex flex-col overflow-hidden`) so the message container (`flex-1 min-h-0 overflow-y-auto pb-10`) stops strictly **above** a solid `shrink-0 bg-white relative` composer dock.
- Add a `pointer-events-none` top linear gradient fade (`-top-11 h-11 bg-gradient-to-t from-white via-white/85 to-transparent`) directly above the composer pill, plus a centered circular `↓` jump-to-bottom pill (`-top-11`) visible only when scrolled `> 28px` from bottom. Keep the bottom-right floating `Messages` pill cleanly positioned.
- **Live Home operational pulse pills:** Replace static idle emptiness on Home with compact clickable status pills backed by quick server reads (`1 open shift`, `N notes held`, `N denials`), strictly gated by user abilities (`view_schedule` / `review` / billing).
- **`@Client` / `@Staff` / `/` Workflow Picker:** Typing `@` opens a lightweight floating autocomplete menu of caseload clients & staff; typing `/` opens `/cover`, `/appeal`, `/gaps`, `/notes` workflow starters. Selecting an `@` entity attaches its verified ID to `AssistantContext` for instant tool resolution.
- **Tool-trace chips:** Stream compact collapsible trace pills above each answer (`Checked N records` + individual pills like `Schedule`, `Staff Hours`, `Waystar 835`) instead of raw spinners alone.

### 2. Core Intelligence, Clock & Latency Fixes (`src/lib/ai/assistant/run.ts`)
- **Fix live Central clock:** Replace `toLocaleDateString` on line 57 inside `situation` with `toLocaleString("en-US", { timeZone: "America/Chicago", weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })` so EVVora AI always knows exact Central time without invalidating the cached `SYSTEM` prefix.
- **Per-model adaptive effort:** Map `output_config: { effort }` to `"low"` for Haiku/Sonnet and `"medium"` for Opus/Fable (`claude-opus-5-5`, `claude-fable-5-2`) instead of hardcoding `"low"` for every model.
- **Cross-turn entity memory:** Allow verified `source` refs/IDs from prior turns in `history` (passed safely via client `knownRefs` and **always** re-checked with `canViewPerson` / role abilities server-side) to populate `scope.ids` so follow-up questions (*"Now check her MAR"*) skip redundant `find_clients` round-trips.

### 3. Close Operational Tool Blind Spots (`src/lib/ai/assistant/tools.ts`)
Add three read tools alongside `ALL`, each strictly scoped by role abilities and `canViewPerson`:
1. **`list_staff`** (admin/supervisor only): Lists active staff, weekly scheduled hours vs 40h threshold, expiring credentials/trainings, and open shift eligibility.
2. **`get_billing_and_denials`** (billing/admin only): Reads held claims, Waystar batch queue totals, and `835` denial reason codes (`CO-16`, etc.) paired with matching Service Agreements/lines.
3. **`get_evv_status`**: Live clocked-in shifts (who is on shift right now, elapsed time, geofence status), missed clock-outs, and agency/client EVV compliance rate.

### 4. Human-in-the-Loop Action Cards (`propose_action` + `executeApprovedAction`)
- Extend `src/lib/ai/assistant/types.ts` with `AssistantActionProposal` discriminated union & `{ type: "action"; action: AssistantActionProposal }` stream event:
  - `cover_shift`: Ranked oriented candidates under 40h OT with drive-time estimate -> 1-click **`Assign`** per candidate or **`Offer to all eligible DSPs`**.
  - `stage_corrected_claim`: Displays `835` denial code (`CO-16`) + matching SA modifier line -> **`Stage Corrected Claim`** (strictly stages into Waystar Queue for review — NEVER auto-submits a claim) + optional **`Download Appeal PDF`**.
  - `return_held_note`: Displays missing compliance items + pre-drafted respectful feedback -> **`Return to <Staff>`** (returns note & sends via EVVora Messages).
  - `send_signing_codes`: Displays migrated/active clients missing visit signing PINs (`issueClientCode`) -> **`Send all N SMS codes`**.
  - `send_message`: Direct in-app EVVora message draft -> **`Send message`** (instead of saving an `"Other file"` PDF).
- Implement `executeApprovedAction` in `src/app/(app)/assistant/actions.ts`:
  - Validates explicit `{ confirmed: true }` + Zod input schema + exact user abilities + `canViewPerson` per client.
  - Writes an `audited(db, { userId }).event(...)` audit log entry naming both the executed action and assistant approval.
  - Strictly preserves non-negotiable guardrails: EVVora AI must **never** auto-sign/approve caregiver notes, auto-submit Waystar claims, or clock a caregiver out remotely.

### 5. Iconic `<LoonaMark />` Minnesota Brand Icon & WAAPI Lake Glide (`src/components/assistant/loona-mark.tsx`)
Replace the generic `✧` sparkle icon across EVVora AI (sidebar `EVVora AI` pill, chat bylines, composer chip, and inline tool status pill) with the custom `<LoonaMark />` SVG component modeled directly after `docs/design-refs/agent-2/evvora-loona-iconic-mockup.html`, `evvora-loona-01-icon-system.png`, `evvora-loona-02-motion-states.png`, and `evvora-loona-03-live-chat.png`:
- **Optical Sizing (`optical="sm" | "lg"`):** Sizes `<= 24px` automatically use `optical="sm"` (single bold collar band, 1 wing dot, `1.15×` star & beak for crisp `16px`–`22px` legibility); sizes `>= 28px` render `optical="lg"` (3-stripe MN Loon collar, 3 wing dots, rosy blush). Support light & dark (`#231F1D`) surfaces cleanly.
- **Single Focal Point + Decoupled WAAPI Lake Glide:** Keep sidebar and composer icons calm (`idle`). Animate ONLY the active inline status pill during tool lookups (`thinking`) using decoupled coprime WAAPI animations (`2.4s` X glide `-3px ↔ +3px`, `1.6s` Y buoyancy & `±1.4deg` roll, `2.6s` North Star rotation).
- **Interruptible Matrix Settle & Accessibility:** On exiting `thinking`, capture `getComputedStyle(el).transform` and settle smoothly over `240ms cubic-bezier(0.23, 1, 0.32, 1)` (zero snap). Use steady `-5deg` (`180ms`) `listening` head tilt while typing (no per-keystroke bounce), a single `360ms` `approved` nod+star pop on Action Card approval, `@media (hover: hover) and (pointer: fine)` hover gating, `100ms scale(0.95)` press feedback, and `prefers-reduced-motion: reduce` opacity-only fallback.

## Copy & Craft Guardrails
- Keep `EVVora` Warm Espresso (`#231F1D`) primary actions, `Newsreader` headings/prose, `Inter`/`Geist` UI, `tabular-nums slashed-zero` on PMIs and claim numbers.
- Zero middots (`·`), zero `"PASS"` badges, zero `"SIRS"`, zero repetitive `"245D"` clutter, zero `transition: all`.

## Verification
1. Run `npm run lint`, `npx tsc --noEmit`, `npm test`, and `npm run build`.
2. Add tests verifying:
   - Live Central clock string appears in `situation` and permission-gated tools refuse unauthorized roles (`Denied`).
   - `executeApprovedAction` rejects unconfirmed calls and logs `audited` events for approved shift cover, claim staging (never auto-submit), held-note return, and signing PIN SMS.
3. Verify in browser across all 4 Agent 2.0 workflows:
   - Home pulse pills + `@` mention autocomplete
   - Long scrolled response showing clean 44px fade above the composer with zero text overlap + `↓` scroll-to-bottom button
   - 1-click Action Card approval updating live state cleanly.
