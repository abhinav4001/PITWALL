# F1 Web App — Production Redesign Plan

You are redesigning and re-engineering this Formula 1 hobbyist web application into a production-grade, bug-free, high-craft platform. You have full freedom to redesign the UI, layout, navigation, and architecture from the ground up so everything looks cohesive, professional, and 100% functional.

### Installed Skills & Tooling to Use
- **UI & Craft:** Apply the installed `design-taste-frontend`, `unslop`, `impeccable`, and `emil-design-eng` skills for layout hierarchy, typography, spacing, micro-interactions, and eliminating generic "AI-made" UI (no purple gradients, no glowing blobs, no fake/non-functional buttons).
- **Engineering Discipline:** Apply `karpathy-guidelines` and `ponytail-audit` for surgical changes, strict error handling, and removing technical debt.
- **Verification:** Use the **Playwright MCP** if connected; otherwise verify via headless Playwright or local dev server + curl/browser checks to test interactive flows, responsive layouts, and confirm zero console or network errors.

---

### MANDATORY LEVEL-GATE PROTOCOL (RUN AFTER EVERY SINGLE LEVEL)
Execute **only the single Level requested in the current prompt**. Do NOT move to the next Level until all 4 gate checks pass:
1. **Dead & Conflicting Code Purge:** Scan the entire repo for unused components, orphaned CSS/styles, legacy API helpers, dead routes, stale state, or old code that conflicts with the new architecture. **Delete it completely.**
2. **Static & Build Verification:** Run TypeScript typechecking, linting, and a full production build. Fix every error and warning—zero hacks or `@ts-ignore`.
3. **Runtime & Browser Verification:** Start the app and verify every button, filter, tab, and API call added or touched in this Level (using Playwright MCP if connected; otherwise headless Playwright or local dev server + curl/browser checks). Confirm zero browser console errors, zero uncaught promise rejections, and zero broken network requests.
4. **Gate Report & Stop:** Print a concise report of (a) what was built, (b) exact files/code deleted during cleanup, and (c) build + verification status. **Stop and wait for approval before starting the next Level.**

---

### LEVEL 1: Codebase Audit, API Health Check & Architecture Cleanup
1. Inspect the entire repository structure, framework, dependencies, routing, and existing API layer.
2. Audit and test every existing API endpoint in the codebase. Fix or replace broken/deprecated endpoints:
   - Replace any dead `ergast.com` calls with **Jolpica-F1** (`https://api.jolpi.ca/ergast/f1/`), setting a clean `User-Agent` header, handling pagination (`limit` max 100 + `offset`), and respecting 4 req/s / 500 req/hr limits with response caching.
   - Use **OpenF1** (`https://api.openf1.org/v1/`) exclusively for **completed/historical sessions** (no paid live-timing dependency). Add a centralized rate-limit queue + client/server cache respecting OpenF1's free-tier limit (3 req/s, 30 req/min).
   - Filter out cancelled sessions/meetings (`is_cancelled === true`) so cancelled rounds never break the schedule or session selectors.
3. Rip out broken live-WebSocket/polling loops, unused npm packages, dead utilities, and redundant API wrappers.
4. **Run Mandatory Level-Gate Protocol.**

---

### LEVEL 2: Design System, Navigation Flow & Dynamic Next-Race Experience
1. Establish a cohesive motorsport design system:
   - Crisp typographic hierarchy with strict tabular numerals (`font-variant-numeric: tabular-nums`) for all lap times, gaps, points, speeds, and countdowns.
   - High-contrast pit-wall dark palette with intentional surface hierarchy, clean borders, accessible contrast, and official team color tokens (supporting all 11 constructors / 22 drivers).
   - Consistent button, tab, badge, table, skeleton loader, and error/empty state primitives—every control must have real hover, focus, active, disabled, and loading states.
2. Rebuild the global layout, navigation bar, and page-to-page flow so users move effortlessly between Home/Next Race, Championships, GP Session Telemetry, and Team Radio/Race Control with zero dead links or non-functional buttons.
3. **Dynamic Next-Race Site Adaptation:**
   - Automatically detect the next upcoming Grand Prix from the calendar API (skipping cancelled rounds).
   - Dynamically adapt the homepage hero and accent theming to the **upcoming circuit**: render the accurate circuit track layout visual/SVG, circuit specs (country, laps, lap length, corners, straight/overtake zones), session timetable converted to the user's local timezone, and a live countdown timer.
   - Handle race-weekend-in-progress and off-season states cleanly so the page never shows broken dates or NaN timers.
4. **Run Mandatory Level-Gate Protocol.**

---

### LEVEL 3: Drivers' & Constructors' Championship Hub
1. Redesign the Championship page with a clean, fast switcher (or split view on wide screens) for both **Drivers' Championship** and **Constructors' Championship** standings (powered by Jolpica-F1).
2. Build a broadcast-grade standings table with sharp typography: position, position delta/trend, driver number, team color accent bar, driver/constructor name, wins, podiums, points, and gap to leader.
3. **Champion / Leader Special Design:**
   - Give P1 (current championship leader or mathematically clinched champion) a refined, unmistakable visual design—elevated spotlight card + subtle championship gold accent treatment and crown/trophy indicator that feels editorial and motorsport-authentic, not flashy AI slop.
4. **Dynamic Championship Contender & Title Probability Engine:**
   - Dynamically compute each driver's and constructor's mathematical title status from the live standings and remaining calendar (accounting for remaining Grand Prix rounds + remaining Sprint weekends and maximum remaining points available for drivers vs. constructors).
   - Display both **mathematical eligibility** (Clinched / In Contention / Eliminated) and a **dynamic Championship Chance %** model that recalculates automatically whenever standings or remaining rounds update, with a clean tooltip explaining how the probability is calculated.
5. **Run Mandatory Level-Gate Protocol.**

---

### LEVEL 4: Completed GP Session Tracker & Car Telemetry Hub
1. Replace the broken live-tracking page with a **GP Session Replay & Telemetry Hub** that lets users inspect all completed sessions from the current/latest Grand Prix weekend (and switch to any previous completed GP weekend): **FP1, FP2, FP3, Sprint Qualifying, Sprint, Qualifying, and Race**.
2. Build interactive, responsive telemetry visualizations using OpenF1 completed session endpoints (`/v1/sessions`, `/v1/drivers`, `/v1/laps`, `/v1/car_data`, `/v1/position`, `/v1/intervals`, `/v1/weather`):
   - **Driver & Lap Selector:** Allow selecting 1 or 2 drivers to compare on any lap.
   - **Windowed Telemetry Fetching:** Always filter `/v1/car_data` by `session_key`, `driver_number`, and the selected lap's `date_start` to lap-end timestamp window (never fetch an unfiltered full-race `car_data` payload).
   - **Telemetry Channels:** Visualize **Throttle / Acceleration (%)**, **Brake (engaged / %)**, **Speed (km/h)**, **RPM**, and **Gear** synchronized along distance/time with synchronized crosshair tooltips.
   - **2026 Regs Compatibility:** If the `drs` field is `null` (2026+ sessions under Active Aero / Overtake Mode rules), hide the legacy DRS strip cleanly instead of rendering broken/empty bars; display DRS only on historical 2023–2025 sessions where data exists.
   - Show session leaderboard/classification, lap/sector times (with purple/green/yellow sector indicators), and track/air weather conditions.
3. **Run Mandatory Level-Gate Protocol.**

---

### LEVEL 5: Tyre Wear, Stints & Pit Strategy View
1. Integrate a dedicated **Tyre Strategy & Wear** module inside the GP Session Hub using OpenF1 `/v1/stints` and `/v1/pit` endpoints.
2. Visualize every driver's full stint timeline across the session:
   - Accurate Pirelli compound colors and badges (Soft = Red, Medium = Yellow, Hard = White, Intermediate = Green, Wet = Blue).
   - Stint start/end laps, **tyre age at stint start** (fresh vs. scrubbed), total laps run on each set, and estimated wear/degradation progression per stint (correlating stint age with lap-time drop-off where available).
   - Pit stop markers with pit lane duration and lap numbers.
3. Make stint rows interactive (hover/click to inspect exact stint breakdown and lap pace).
4. **Run Mandatory Level-Gate Protocol.**

---

### LEVEL 6: Team Radio Player & Session Flags / Race Control Redesign
1. **Team Radio Redesign (`/v1/team_radio`):**
   - Build a clean, custom pit-wall audio feed with driver headshot/code badge, team color strip, lap/UTC-to-local timestamp, filter by driver, and search/sort controls.
   - Custom audio player per clip with Play/Pause, interactive progress scrubber, waveform/level visual, current time / total duration, and playback speed (1x / 1.25x / 1.5x).
   - Enforce **single active playback** (playing a new clip automatically pauses the previous one) and handle missing/corrupt audio URLs cleanly without UI errors.
2. **Session Flags & Race Control Feed (`/v1/race_control`):**
   - Build a high-visibility **Session Flag Status Banner** and filterable chronological **Race Control Feed**.
   - Accurately style and color-code every flag and track status: **Green Flag**, **Yellow / Double Yellow** (with sector number), **Red Flag**, **Safety Car (SC)**, **Virtual Safety Car (VSC)**, **Blue Flag**, **Black & White / Penalty**, **Checkered Flag**, plus stewards' investigations and track-limit deletions.
   - Allow filtering by category (All, Flags & SC, Investigations/Penalties, Track Limits).
3. **Run Mandatory Level-Gate Protocol.**

---

### LEVEL 7: Full-Site QA, Performance Polish & Final Dead-Code Sweep
1. Perform a full repository sweep to eliminate every remaining unused file, unused export, unused CSS rule, leftover `console.log`, commented-out block, or duplicate helper.
2. Run a complete end-to-end walkthrough (using Playwright MCP if connected, or headless Playwright / local browser check) across desktop (1440px) and mobile (390px) viewports covering:
   - Homepage & dynamic Next-Race hero/countdown/track layout
   - Drivers' & Constructors' Championships, Champion spotlight, and title chance indicators
   - GP Session switching (FP1/Quali/Race + previous GP), telemetry comparison (throttle, brake, speed, RPM, gear), and tyre stint visualization
   - Team Radio audio playback switching + Race Control flag filters
   - Network check (zero 4xx/5xx/429 rate-limit failures) and Console check (zero errors or React hydration/key warnings).
3. Confirm final production build succeeds cleanly, delete `REDESIGN_PLAN.md` if no longer needed (or ask before deleting), and output a concise summary of the final architecture and how to run the site locally.
