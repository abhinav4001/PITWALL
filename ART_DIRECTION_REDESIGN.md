# Pitwall F1 — Editorial Motion & Design System Overhaul

You are redesigning the frontend of my Formula 1 web application (`web/` directory, backed by the Python `src/pitwall/` API) to adopt a cohesive, art-directed motorsport design system inspired by high-craft editorial F1 telemetry sites.

### Rules & Guardrails
- **Do NOT break the Python backend (`src/pitwall/`):** Keep all existing FastAPI/Python endpoints (`api/app.py`, `api/telemetry.py`, `api/strategy.py`, `data/jolpica.py`, `data/openf1.py`, `data/radio.py`, `engine/championship.py`, etc.) intact and working. Inspect the frontend (`web/`) first to see the exact framework, router, and API hooks before editing.
- **Zero external hardcoded driver assets:** Do NOT use any Kimi Antonelli copy, `helmet3.glb`, or `storage.getlayers.ai` URLs. Every stat, race, circuit, standings row, telemetry trace, and radio clip MUST come from our live `pitwall` backend APIs.
- **Apply installed skills:** Use `design-taste-frontend`, `unslop`, `impeccable`, `emil-design-eng`, and `karpathy-guidelines`.
- **Gate after every Phase:** Delete dead/conflicting CSS or legacy components, run typecheck + linter + production build, and verify in the browser (zero console/network errors) before stopping for approval.

---

### CORE DESIGN SYSTEM (APPLY ACROSS THE ENTIRE SITE)

1. **Palette & Theme (Fixed Editorial Light/Dark Surface System — No Dark-Mode Toggle):**
   - Light ground: `--background: #f7fafb` (ice-50), `--surface-muted: #ebeef1`, `--border-muted: #dfe5e9`
   - Ink on light: `--foreground: #090a0b`, `--foreground-muted: rgb(9 10 11 / 0.35)`
   - Dark surfaces (alternating sections & telemetry/pit-wall panels): `--surface-black: #090a0b`, `--surface-dark: #0e0f14`, `--surface-dark-raised: #1b1d24`, `--border-on-dark: #2a2d36`
   - Ink on dark: `--foreground-on-dark: #ffffff`, `--foreground-on-dark-muted: #b6c1c8`, `--foreground-on-dark-faint: rgb(255 255 255 / 0.4)`
   - Primary accent: `--accent: #02d2e3` (cyan-400), `--accent-muted: rgb(2 210 227 / 0.25)`
   - Keep official F1 team colors and Pirelli tyre compound colors strictly for data indicators (standings bars, telemetry lines, stint badges, race-control flags).

2. **Typography (Google Fonts: Oswald + Space Grotesk):**
   - **Display (`--font-display`):** `Oswald` (400, 500, 700), bold, uppercase, tight leading (`0.95` for mastheads, `0.72` for stat figures), tight tracking (`-0.08em` on big figures).
   - **UI / Body (`--font-sans`):** `Space Grotesk` (400, 500, 700), uppercase for nav, eyebrows, labels, and panel metadata; clean sentence case for long race-control/radio text where needed.
   - Enforce `font-variant-numeric: tabular-nums` on all lap times, points, gaps, countdowns, speeds, and percentages.

3. **Signature UI Primitives (Reusable Across All Pages):**
   - **Bracket Panels:** Borderless, transparent or dark panels framed by four `10×10` corner SVG strokes (`M0 0.5H10V10.5` rotated for all 4 corners).
   - **Chamfered Cyan-Flood Buttons:** Bottom-right chamfered SVG/clip-path buttons (`#0e0f14` fill, `1px` `--accent` stroke, cyan label + arrow) where hovering floods the button left-to-right with `var(--accent)` (`scaleX(0) → scaleX(1)` over `250ms cubic-bezier(0.33, 0, 0, 1)`) and flips the label/arrow to `#090a0b`.
   - **Motion Engine:** Install/use `lenis` for smooth scrolling (disabled under `prefers-reduced-motion: reduce`), word/letter reveal transitions (no `overflow: hidden` clipping descenders, visually-hidden accessible text copy), and damped spring motion.
   - **Contour Canvas Backdrop:** A lightweight 2D Canvas marching-squares animated contour field (`LINE_SCALE 3.8`, `LINE_COUNT 2.5`, `WAVE_AMOUNT 0.37`, `WAVE_SPEED 1.66`, paused when off-screen) rendered in `rgb(9 10 11 / 0.08)` on light surfaces and `rgb(255 255 255 / 0.1)` on dark surfaces.
   - **Chequered Flag Dissolve Seam:** A scroll-scrubbed 2D Canvas band (`34svh`, `CELL 24px`, `SOLID_UNTIL 0.16`, `ACCENT_SHARE 0.06` cyan squares) transitioning cleanly between light and dark sections.

---

### PHASE 1: Design System Foundation, Navigation Shell & Motion Primitives
1. Inspect `web/` (`package.json`, routes, styles, components). Install `lenis` if not present and load `Oswald` + `Space Grotesk`.
2. Replace old global CSS variables with the 3-tier token system above (`#f7fafb`, `#090a0b`, `#02d2e3`).
3. Build reusable primitives:
   - `BracketPanel`
   - `ChamferButton` (solid dark & hollow variants with cyan hover flood)
   - `ContourBackdrop` (2D marching-squares canvas, IntersectionObserver-gated)
   - `ChequeredDissolve` (scroll-scrubbed transition seam, `carry="light" | "dark"`)
   - `Masthead` (fixed/sticky editorial header: custom SVG logo left, centered uppercase nav links `HOME`, `CHAMPIONSHIP`, `TELEMETRY`, `RADIO & FLAGS`, right-side `[ PITWALL → ]` action, and full-screen animated mobile menu sheet with `Escape` close & scroll lock).
4. **Run Gate:** Remove orphaned old CSS/primitives, run typecheck + build, verify in browser, and **STOP for approval**.

---

### PHASE 2: Landing Page — Editorial Sticky Stack & Interactive Next-Race Hero
Rebuild the Landing Page as a 4-section editorial flow using a **Sticky Receding Stack** for the first two sections (each pins at `top: 0`, and as the next section covers it, the inner wrapper scales toward `0.9` on desktop and darkens up to `55%` black—shade only on mobile):

1. **Section 1 — Next-Race Hero (Light `#f7fafb` surface + Contour Backdrop):**
   - Full-viewport (`100lvh`) hero with a brief, non-blocking loading veil that lifts cleanly once initial next-race data resolves.
   - **Left rail:** Season eyebrow (`SEASON_2026`), huge `Oswald` 700 display headline showing the **Next Grand Prix** name (dynamically fetched from `pitwall`), plus meta rows (Circuit name, Country, Round number, local session dates).
   - **Centerpiece (Replacing 3D Helmet):** Large, crisp, interactive **Next-Race Circuit Layout** (accurate Lusail / dynamic next-race SVG) overlaid on the animated `ContourBackdrop`, with a subtle glowing apex/sector highlight and live countdown timer.
   - **Right rail:** Two `BracketPanel` cards:
     - *Panel 1 — Next Session:* Session name, local timezone start time, and mini circuit specs (laps, length, turns).
     - *Panel 2 — Championship Snapshot:* Live P1 Driver, P1 Constructor, and Points Gap in `Oswald` 38px tabular numerals.
   - **Bottom actions row:** Primary `ChamferButton` (`OPEN TELEMETRY →`) + quick links to Championships & Radio.

2. **Section 2 — Circuit Telemetry & Season Map (Dark `#090a0b` surface + Chequered Dissolve `carry="light"`):**
   - Top seam uses `ChequeredDissolve` (`carry="light"`).
   - **Interactive Circuit Trace Stage:** Background halftone dot grid + crawling dashed grid axes + pulsing hub ring + the **current/next circuit ribbon** that animates a **6-second clockwise hot lap** on scroll-in (cyan additive glow + white hot tip slowing through corners and accelerating on straights), cooling to a crisp closed lap, with a cursor reticle interaction on hover.
   - **Left rail:** `THE SEASON SO FAR.` in cyan `Oswald` with white period, cyan rule, and concise live season summary.
   - **Bottom-right Standings Plate:** Chamfered `277×78` cyan-bordered plate with spinning SVG globe + `F1 / 2026` on the left and live `P1 Leader`, `Races Completed`, and `Next Round` on the right.

3. **Section 3 — Calendar Strip & Paddock Brief (Light `#f7fafb` surface + Contour Backdrop + Chequered Dissolve `carry="dark"`):**
   - `FROM THE PADDOCK.` masthead + key storyline/latest completed GP summary + `ChamferButton` (`EXPLORE STANDINGS →`).
   - Right-hand `BracketPanel` showing the **Latest Completed GP** results (Winner, P2, P3, Fastest Lap).
   - **Bottom Dark Band (`#090a0b`):** 5-round horizontal calendar strip (2 previous rounds with winner badges, current/next **LIVE/NEXT** round framed in animated cyan brackets with pulsing dot, and 2 upcoming rounds) joined by crawling dashed connectors.

4. **Section 4 — Editorial Sign-Off Footer (Cyan `#02d2e3` outer frame with `16px` inset `#090a0b` panel + white 10% `ContourBackdrop`):**
   - Custom logo top-left, `KEEP PUSHING FORWARD.` top-right, large `Oswald` navigation column on the left, and bottom row with attribution + links.

5. **Run Gate:** Delete old unused landing page components, run typecheck + build, verify desktop & mobile in browser, and **STOP for approval**.

---

### PHASE 3: Match All Inner Pages to the New Design System
Restyle every existing inner page to match the exact same **Oswald + Space Grotesk + `#f7fafb` / `#090a0b` / `#02d2e3` + BracketPanel + ChamferButton** visual language while preserving 100% of their working functionality and `pitwall` API integrations:

1. **Championship Page (Drivers + Constructors):**
   - Light editorial header (`CHAMPIONSHIP STANDINGS.`) with `ContourBackdrop` and chamfered Drivers/Constructors toggle.
   - Refined P1 **Champion / Leader Spotlight** inside a dark `#0e0f14` `BracketPanel` with championship accent treatment.
   - High-contrast standings table with tabular numerals, team color bars, mathematical title status badges, and dynamic **Championship Chance %** bars.

2. **GP Telemetry & Tyre Strategy Page:**
   - Dark `#090a0b` pit-wall surface with crisp `#2a2d36` borders and cyan `#02d2e3` active states.
   - Restyle Year / GP / Session / Driver / Lap selectors with sharp geometric inputs and `BracketPanel` containers.
   - Keep all working Throttle, Brake, Speed, RPM, Gear, Weather, and Pirelli Tyre Stint / Wear charts intact, styled to match the new palette and `Oswald` / `Space Grotesk` typography.

3. **Team Radio & Race Control Flags Page:**
   - Default to the **latest completed year & newest completed GP** (never hardcoded 2024/US GP).
   - Restyle the Team Radio audio cards and Race Control Flag feed with `BracketPanel` geometry, cyan active playback scrubbers, and unmistakable FIA flag color coding.

4. **Run Final Gate:** Sweep for any leftover dead code, unused styles, or console/network errors across all routes on desktop (`1440px`) and mobile (`390px`), confirm production build is green, and output a final summary.
