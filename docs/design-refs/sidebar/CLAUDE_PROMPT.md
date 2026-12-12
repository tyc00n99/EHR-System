# Claude Code Prompt — Fluid Push + Magnetic Left-Edge Auto-Peek Sidebar

First open and inspect all design reference files in `docs/design-refs/sidebar/`:
- `evvora-sidebar-fluid-peek.html` (source of truth for the `docked` / `collapsed` / `peeking` state machine, gliding pill geometry, and pointer timing)
- `evvora-sidebar-hybrid-docked.png` & `evvora-sidebar-hybrid-peek.png`

## Objective
Upgrade EVVora's left navigation sidebar (`src/components/app-shell.tsx` or your active sidebar shell component) to fix the abrupt collapse snap and list hard-cuts by implementing **Fluid Push + Magnetic Left-Edge Auto-Peek** plus **shared gliding hover/active pills and a colored pipeline spine bead**, engineered to `/apple-design`, `/emil-design-eng`, and `/animate` standards.

## Requirements

1. **3-State Sidebar (`docked` | `collapsed` | `peeking`):**
   - **`docked`:** Outer slot reserves fixed width (`248px`); inner sidebar sits flush (`#FAF9F7`, `border-right`).
   - **`collapsed`:** Outer slot shrinks smoothly `248px → 0px` (`250ms cubic-bezier(0.32, 0.72, 0, 1)`) while the inner panel remains **locked at `248px`** and slides smoothly off-left (`translateX(-100%)`, `opacity: 0`). This guarantees multi-word labels (`Electronic Visit Verification`) never wrap or squish mid-transition.
   - **`peeking` (Left-Edge Auto-Pull-Up):** When `collapsed`, render an invisible `24px` vertical hover strip along the left viewport edge (`@media (hover: hover) and (pointer: fine)` only) with a whisper-thin `3.5px` visual edge affordance pill.
     - Hovering the `24px` strip waits **`65ms`** (prevents accidental edge grazes), then floats the inner sidebar out over the full-bleed workspace (`top: 10px; bottom: 10px; left: 10px; width: 252px; border-radius: 16px`, elevated frosted surface `rgba(250, 249, 247, 0.90)` + `backdrop-filter: blur(22px) saturate(180%)` + soft shadow) **without shifting the main content grid** (`slot` stays `0px`).
     - Moving the cursor out of the peeking sidebar waits **`180ms`** (diagonal mouse movement grace period; re-entering cancels cleanly) before sliding back off-left.
     - Show a crisp **`Pin`** button inside the top-right of the peeking sidebar (replacing collapse icon) to dock it back to `docked` in 1 click. Keep a subtle `Sidebar` reopen button in the top header when collapsed for touch/trackpad convenience.
   - **Keyboard shortcut (`⌘\` / `Ctrl+\`):** Toggle `docked` ↔ `collapsed` **instantly (`0ms`)** per Emil Kowalski's high-frequency keyboard discipline.

2. **Gliding List Navigation (`Clients` → `Denials`):**
   - Replace discrete per-row background flashes with one shared **gliding hover pill** (`185ms cubic-bezier(0.23, 1, 0.32, 1)`, `transform: translateY(...)` + `height`) and one shared **gliding active white pill** tracking pointer/route position smoothly across rows.
   - Add a **floating vertical spine bead** (`3.5px` pill aligned over the active section rail) that glides vertically and smoothly transitions background color between sections (`#B85A3F` Care Delivery, `#2563EB` Documentation, `#156B45` Revenue Cycle).

3. **Accessibility & Craft:**
   - Honor `@media (prefers-reduced-motion: reduce)` (opacity crossfades only, zero sliding/transform travel) and `@media (prefers-reduced-transparency: reduce)` (solid `#FAF9F7` instead of backdrop blur).
   - Never use `transition: all`; add subtle `active:scale-[0.97]` press feedback (`100ms ease-out`) on buttons.

## Verification
Run `npm run lint`, `npx tsc --noEmit`, `npm test`, and `npm run build`. Test in desktop Chrome/Safari:
1. Collapse via click -> verify zero wrapping/squishing on `"Electronic Visit Verification"`.
2. Move pointer to the left `24px` edge -> verify `65ms` intent trigger smoothly floats the frosted sidebar up without nudging the `Schedule` grid; click `Pin` -> docks smoothly; press `⌘\` -> toggles instantly (`0ms`).
3. Sweep cursor smoothly down `Clients → Team → Schedule → Notes → Waystar Queue → Denials` -> verify continuous pill & colored spine bead glide.
