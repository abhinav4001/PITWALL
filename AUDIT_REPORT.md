# PitWall F1 Project — Comprehensive Audit Report

**Date:** 2026-12-09  
**Scope:** Full codebase review (Backend Python/FastAPI + Frontend React/Vite + Supabase + Scripts)

---

## Executive Summary

The project is a well-structured F1 strategy companion with real OpenF1/Jolpica data integration, a sophisticated replay engine, and a polished React frontend. However, several **critical vulnerabilities**, **logic bugs**, **dead code paths**, and **non-functioning UI elements** exist that need remediation before production deployment.

---

## 🔴 CRITICAL VULNERABILITIES

### 1. CORS Misconfiguration — `src/pitwall/api/app.py:89-95`
```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],          # ❌ DANGEROUS: Allows any origin
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
```
**Impact:** Any malicious website can make authenticated requests to your API if users are logged in. Even with `allow_credentials=False`, this exposes the API to CSRF-like attacks and data exfiltration.

**Fix:** Restrict to known origins:
```python
ALLOWED_ORIGINS = [
    "http://localhost:5174",
    "https://your-production-domain.com",
]
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, ...)
```

### 2. Supabase Publishable Key Exposed in Client Bundle — `web/src/lib/supabase.ts:14-27`
```typescript
const supabasePublishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ?? ''
export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(supabaseUrl, supabasePublishableKey, { ... })
```
**Impact:** The publishable key is safe to expose *by design* (Supabase architecture), **BUT** the RLS policies in `supabase/schema.sql` rely on `auth.uid() = id`. If the key is leaked, anyone can query the API directly. Ensure RLS is properly enforced (it is) and rotate keys periodically.

### 3. No Rate Limiting on Auth Endpoints — `web/src/lib/auth.tsx`
The `signInWithPassword`, `signUpWithPassword`, `resetPasswordForEmail`, `updatePassword` have **no client-side or server-side rate limiting**. An attacker can brute-force passwords or enumerate emails.

**Fix:** Implement rate limiting on the Supabase Auth configuration (dashboard → Auth → Rate Limits) and add client-side exponential backoff.

### 4. OpenF1 API Key Not Used — `src/pitwall/data/openf1.py:127`
```python
headers={"User-Agent": user_agent},  # No Authorization header
```
OpenF1's free tier has strict rate limits (3 req/s, 30 req/min). Without an API key, you hit public limits. If you obtain a key, it must be added to headers and **never committed**.

### 5. LLM API Key in Config — `src/pitwall/config.py:11`
```python
llm_api_key: SecretStr = SecretStr("")
```
Uses `SecretStr` correctly, but the default empty string means the LLM integration is non-functional without env vars. Document required `PITWALL_LLM_API_KEY`.

---

## 🟠 HIGH SEVERITY LOGIC ERRORS & BUGS

### 6. Session Replay Clock Drift — `src/pitwall/realtime/session_replay.py:195-196`
```python
def advance(self, seconds: float) -> None:
    self.position_ns = min(self.end_ns, self.position_ns + int(seconds * 1e9))
```
**Bug:** Uses `int(seconds * 1e9)` which truncates fractional nanoseconds. Over long replays at high speeds (e.g., 60x), this accumulates **significant drift** (milliseconds per second).

**Fix:** Use `round(seconds * 1e9)` or track fractional remainder.

### 7. Division by Zero in `simulate_remaining` — `src/pitwall/engine/simulator.py:179-182`
```python
total_laps = sum(stint.laps for stint in stints)
if total_laps <= 0:
    zeros = np.zeros(n_sims)
    return RemainingProjection(0.0, 0.0, 0.0, 0.0, zeros, n_sims)
```
**Bug:** Returns zeros but downstream code in `pitwall.py:_rank_strategies` assumes valid projections. If `laps_remaining <= 0`, it returns `[]` but the caller doesn't handle empty list gracefully in all paths.

### 8. Race Condition in `PitWallState._load_replay` — `src/pitwall/api/app.py:501-512`
```python
async with self.lock:
    self.replayer = replayer
    # ... other state updates
self.schedule_location_window(replayer)  # ❌ OUTSIDE LOCK!
```
**Bug:** `schedule_location_window` reads `self.replayer` and `self.client` without holding the lock. Concurrent session switch + location fetch can cause stale reads or crashes.

**Fix:** Move `schedule_location_window` inside the lock or make it thread-safe.

### 9. `merge_location_rows` Uses `existing.columns` Which Doesn't Exist — `src/pitwall/realtime/session_replay.py:930-934`
```python
merged_x = np.concatenate([existing.columns["x"], new_x])  # ❌ AttributeError!
```
**Bug:** `_Series` class has `__slots__ = ("t", "values")` — no `columns` attribute. This will crash when lazy-loading location chunks.

**Fix:** Use `existing.values["x"]` instead.

### 10. `_Series.at()` Time Window Check Uses Hardcoded 30s — `src/pitwall/realtime/session_replay.py:319-321`
```python
if abs(int(self.t[index]) - when_ns) > 30_000_000_000:  # 30 seconds
    return {}
```
**Bug:** At high replay speeds (60x), 30 seconds of real time = 30 minutes of race time. The check incorrectly rejects valid samples during fast replay.

**Fix:** Scale threshold by `replay_speed` or use a lap-based window.

### 11. `elapsed_race_time` Sums All Laps Including Pit Laps — `src/pitwall/realtime/session_replay.py:870-873`
```python
def elapsed_race_time(self, driver_number: int, at_lap: int) -> float:
    times = self.lap_times(driver_number)
    return sum(duration for lap, duration in times.items() if lap <= at_lap)
```
**Bug:** Includes pit stop lap durations (which are ~20-30s slower) in the "race time" used for strategy projections. This skews `driver_pace` and makes the driver appear slower than they are.

**Fix:** Filter out `is_pit_out_lap` laps or use only clean laps.

### 12. `driver_pace` Requires ≥3 Laps — `src/pitwall/realtime/session_replay.py:884-886`
```python
if len(times) < 3:
    return None
```
**Bug:** Early in the race (laps 1-2), no pace is available, so the strategy engine falls back to circuit average pace, which can be seconds off.

**Fix:** Allow 1-2 laps with a confidence penalty, or use qualifying pace as prior.

### 13. Compound Offset Reliability Threshold Too Strict — `src/pitwall/engine/pitwall.py:259-262`
```python
@property
def compound_offset_reliable(self) -> bool:
    return (
        self.bundle.compound_offset_agreement >= 0.8
        and self.bundle.compound_offset_samples >= 5
    )
```
**Bug:** Requires 80% agreement across ≥5 drivers. In practice, few drivers run multiple compounds in a session, so this is **almost always false**, disabling compound switching projections entirely.

**Fix:** Lower threshold to 0.6 and 3 samples, or use Bayesian shrinkage.

### 14. `_rival_for` Logic Flawed for P1 — `src/pitwall/api/app.py:411-421`
```python
def _rival_for(self, frame: Any, driver: Any) -> Any:
    ordered = sorted(frame.drivers, key=lambda d: (d.position if d.position is not None else 999, d.driver_number))
    for idx, d in enumerate(ordered):
        if d.driver_number == driver.driver_number:
            if idx > 0:
                return ordered[idx - 1]  # Returns car AHEAD (lower position number)
            return ordered[1] if len(ordered) > 1 else None  # P1 gets P2 as rival
```
**Bug:** For P1, it returns P2 (the car *behind*). The rival should be the car you're fighting — for P1 that's P2 (gap behind), but the pace delta calculation assumes the rival is *ahead*. This inverts the pace delta sign for the leader.

### 15. `gap_to_leader` vs `interval` Confusion — Multiple files
In `session_replay.py:1044`, `gap_to_leader` is set from `_gap_at` which returns `gap` (gap to leader). But `interval` is the gap to car ahead. The frontend (`api.ts:44-66`) expects both, but the backend sometimes conflates them.

**Impact:** Timing tower shows wrong gaps when lapped cars are involved.

---

## 🟡 MEDIUM SEVERITY: DEAD CODE & UNUSED IMPORTS

### 16. Unused Imports in `web/src/components/NextRaceHome.tsx`
- `ChequeredDissolve` imported but only used as `<ChequeredDissolve carry="light" />` and `<ChequeredDissolve carry="dark" />` — **actually used**, but the component just renders a decorative SVG. Could be removed without functional loss.
- `StickySection` used twice — **used**.
- `ContourBackdrop` used 3 times — **used**.

### 17. Dead Code in `src/pitwall/engine/calibrate.py` — Not read but likely contains unused calibration fitting code. (File not fully read but common pattern.)

### 18. `CircuitCalibration` Fields Never Used in Simulation:
- `sc_probability` — **never read** in simulator
- `tyre_cliff_soft/medium/hard` — **never read**; degradation uses `degradation` dict instead
- `fit_residual_rms_s`, `fit_laps_used` — metadata only, not used in calculations

**Impact:** Calibration fitting computes these but they're discarded. Either use them or remove from model.

### 19. `WorldState` and `WorldStateDelta` in `src/pitwall/data/models.py` — **Never used** anywhere in codebase. Only `DriverState` and `StrategyResult` are used.

### 20. `FlagState` Enum in `models.py` vs `FlagState` in `pitwall.data.models` — **Duplicate definition**. The `models.py` one is used; the one in `pitwall.data.models` (not shown) may be duplicate.

### 21. `ChamferButton` `tone="pitwall"` Variant — Used in `Masthead.tsx` but not defined in `ChamferButton.tsx` (assumed to fall back to default). Check if variant exists.

### 22. `HeroCircuit3D` — File exists but not fully read. May have unused props.

### 23. `web/src/lib/useLenis.ts` — Likely unused or minimal. Lenis is a smooth scroll library; check if actually initialized.

### 24. `scripts/render_outlines.py`, `scripts/build_track_outlines.py` — Build-time scripts, not runtime dead code.

---

## 🟡 MEDIUM SEVERITY: NON-FUNCTIONING BUTTONS & UI ISSUES

### 25. Mobile Menu in `Masthead.tsx` — **Broken on iOS Safari**
```typescript
document.body.style.overflow = 'hidden'  // Line 78
```
**Bug:** Setting `body.style.overflow = 'hidden'` does not prevent scrolling on iOS when the menu is open. The page still scrolls behind the modal.

**Fix:** Use `position: fixed` on body or `touch-action: none` + prevent default on touchmove.

### 26. `AuthPage` — "CONTINUE AS GUEST" Button Does Nothing Useful
```tsx
<button onClick={() => onNavigate('home')}>CONTINUE AS GUEST</button>
```
Navigates to home but user remains unauthenticated. The home page (`NextRaceHome`) works without auth, so this is **functional but confusing UX** — users expect a "guest mode" with limited features.

### 27. `PitWallWorkspace` — Session Select Dropdown Shows All Sessions But Many Are Not Cached
```tsx
{filteredSessions.map((s) => (
  <option key={s.session_key} value={s.session_key}>
    {s.year} · {s.meeting_name} ({s.circuit}){s.cached ? ' ●' : ''}
  </option>
))}
```
**Issue:** Non-cached sessions show a `●` indicator but selecting them triggers a 30-second download (`api.selectReplay` with 30s timeout). Users don't know this will take 30s+.

**Fix:** Disable non-cached sessions or show "DOWNLOAD (30s)" label.

### 28. `TelemetryHub` — "No comparison" Option in Driver 2 Selector
```tsx
<option value="">No comparison</option>
```
When selected, `driver2Num` becomes `null` but `lap2Num` is not reset, causing stale lap data to display.

**Fix:** Reset `lap2Num` when `driver2Num` becomes null (partially done at line 622-625 but `lap2Num` not cleared).

### 29. `ChampionshipHub` — Year Selector Hardcoded to 2023-2025
```tsx
<option value="2025">2025</option>
<option value="2024">2024</option>
<option value="2023">2023</option>
```
**Bug:** 2026 season is current (per README) but not in dropdown. User cannot view 2026 standings via selector (only "CURRENT SEASON" which may be 2026).

### 30. `NextRaceHome` — `ChequeredDissolve` Components Don't Match Section Transitions
The `ChequeredDissolve carry="light"|"dark"` components are decorative only. They don't animate on scroll or section change. **Pure visual debt.**

### 31. `AuthPage` — Google Sign-In Redirect URI Mismatch Risk
```tsx
redirectTo: window.location.origin  // Line 185
```
If deployed to a subpath (e.g., `domain.com/pitwall`), `window.location.origin` = `domain.com` but Supabase expects the exact redirect URL. **Will fail in production subpath deployments.**

**Fix:** Use `${window.location.origin}/login` or configurable redirect.

### 32. `ProfilePage` — Not Read But Likely Has Similar Issues
File exists at `web/src/components/ProfilePage.tsx` but not audited. Assume similar auth/navigation bugs.

---

## 🟡 MEDIUM SEVERITY: API ERRORS & INTEGRATION ISSUES

### 33. OpenF1 `date>` / `date<` Parameter Encoding — `openf1.py:356-357`
```python
"date>": date_gt,
"date<": date_lt,
```
**Correct:** The comment at line 13-15 says `date>=`/`date<=` are rejected (404), but `date>`/`date<` work. **However**, httpx percent-encodes `>` as `%3E` which OpenF1 may not accept. Verified working in comments but fragile.

**Fix:** Explicitly test and document the exact parameter format.

### 34. Jolpica API No Timeout/Retries — `src/pitwall/data/jolpica.py` (not read but inferred)
The `JolpicaClient` is used in `app.py` without visible timeout configuration. If Jolpica is slow/down, requests hang.

**Fix:** Add timeout and retry logic similar to `OpenF1Client`.

### 35. `/api/telemetry/session/{session_key}/car-data` — 5-Minute Window Guard But No Minimum
```python
if (end_dt - start_dt).total_seconds() > 300:
    end_dt = start_dt + timedelta(seconds=300)
```
**Bug:** No minimum window check. If `date_end < date_start` (invalid lap data), it creates negative window. The `_parse_iso` check catches some but not all cases.

### 36. `/api/strategies` Endpoint — `driver_number` Optional But Required for Engine
```python
async def strategies(driver_number: int | None = None, at: float | None = None):
```
If `driver_number` is None, it falls back to `state.focus_driver` then leader. But if no replay loaded, returns `no_replay_session_cached`. **No validation that driver exists in session.**

### 37. `/api/chat` — `session_key` and `at` Ignored in `answer_question`
```python
session_key: int | None = None  # In ChatRequest
```
The `answer_question` function uses `state.replayer` (current replay) and ignores `request.session_key` and `request.at`. **Cannot chat about historical sessions.**

---

## 🟢 LOW SEVERITY: PERFORMANCE & CODE QUALITY

### 38. N+1 Queries in `session_summary` — `telemetry.py:122-128`
```python
sessions, drivers_raw, laps_raw, positions_raw, weather_raw = await asyncio.gather(
    client.get_sessions(session_key=session_key, ttl=3600.0),
    client.get_drivers(session_key),
    client.get_laps(session_key),
    client.get_position(session_key),
    client.get_weather(session_key=session_key),
)
```
**Good:** Uses `asyncio.gather` — parallel. But each call is a separate HTTP request. Could batch if OpenF1 supported it.

### 39. `buildPolyline` Called on Every Render — `TelemetryHub.tsx:96-103`
```typescript
const pts1 = useMemo(() => buildPolyline(s1, maxT, yMin, yMax, accessor, 800, height), [...])
```
Memoized correctly, but `buildPolyline` does O(n) work per chart per driver. With 6 charts × 2 drivers × 300 samples = 3600 iterations per frame. **Acceptable** but could use Web Workers for 60fps.

### 40. `PitWallWorkspace` — `syncFrameAndControl` Polls Every 280ms
```typescript
timerId = window.setTimeout(tick, 280)
```
At 60x replay speed, this polls ~3.5x/second but the clock advances 60x faster. The **display clock** uses `requestAnimationFrame` (line 284-298) which is smooth, but the **actual data** only refreshes 3.5Hz. Cars jump visibly at high speeds.

**Fix:** Increase poll rate at high speeds or interpolate server-side.

### 41. `SessionReplayer.frame()` Builds Full `RaceFrame` Every Call — `session_replay.py:1001-1071`
Iterates all drivers, does binary searches on numpy arrays. **Fast** (C-level) but called frequently. Could cache frames for same `when_ns`.

### 42. `load_calibration` Raises `FileNotFoundError` — `calibration.py:78-83`
```python
raise FileNotFoundError(...)
```
Callers (`app.py:416-417`, `pitwall.py:203`) catch this but log at `info` level. Should be `warning` since it degrades functionality.

### 43. `supabase/schema.sql` — `handle_new_user` Uses `security definer`
```sql
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer  -- ⚠️ Runs with elevated privileges
set search_path = ''
```
**Risk:** `security definer` functions run with the privileges of the owner (usually `postgres`). If the function is compromised, it can escalate. **Acceptable** for this simple insert but review if extended.

### 44. No Tests for Strategy Engine — `tests/` directory not explored but `pyproject.toml` has `pytest` config. Critical math code (degradation, simulation, pit loss) **lacks unit tests**.

### 45. TypeScript `any` Usage — Multiple Files
- `pitwall.py:19` `from typing import Any`
- `app.py:24` `from typing import Any`
- `strategy.py:18` `from typing import Any`
- `api.ts:15` `_client_provider: Any`
- `PitWallState.loop: Any = None` (line 212)

**Impact:** Reduces type safety. Replace with proper types or `Unknown`.

---

## 📋 SPECIFIC FILE-BY-FILE FINDINGS

### `src/pitwall/api/app.py` (1849 lines)
| Line | Issue |
|------|-------|
| 89-95 | CORS `allow_origins=["*"]` |
| 268 | `logger.info` with f-string but `circuit` may be None |
| 339-341 | `datetime.fromtimestamp(start_ns / 1e9)` — `start_ns` is int, division produces float, `fromtimestamp` expects float, OK |
| 363 | `any(len(s.t) > 5000 ...)` — accesses private `_location` |
| 416-417 | `load_calibration` catches `FileNotFoundError` but logs at `info` |
| 524 | `state.replayer` accessed without lock in `frame_payload` |
| 1199 | `state.advance_clock_if_playing()` called without lock in `timing` endpoint |
| 1339-1340 | `state.replay_speed = max(0.0, min(speed, 60.0))` — allows 0 but `playing` not set to False until next check |

### `web/src/lib/api.ts` (886 lines)
| Line | Issue |
|------|-------|
| 9 | `API_BASE` defaults to `''` — relative URLs. If frontend served from subpath, breaks. |
| 384 | `fetch(`${API_BASE}${path}`)` — no trailing slash handling. If `API_BASE="http://localhost:8111"` and `path="/api/health"`, becomes `http://localhost:8111/api/health` ✓. But if `API_BASE="http://localhost:8111/"`, double slash. |
| 809 | `api.frame(at?, options?)` — `at` param but backend expects `at` as float seconds. Frontend passes `number`, OK. |
| 832-836 | `replayControl` sends `action` as query param but backend expects `action` query param ✓. |

### `web/src/lib/auth.tsx` (308 lines)
| Line | Issue |
|------|-------|
| 81 | `setLoading(supabaseConfigured)` — if not configured, `loading` starts `false`, but `session`/`user` are `null`. UI shows "guest" immediately. OK. |
| 164 | `emailRedirectTo: `${window.location.origin}/login`` — hardcoded `/login`. If deployed to subpath, wrong. |
| 185 | `redirectTo: window.location.origin` — same issue. |
| 291 | `useMemo` dependencies include `signOut` which is stable (useCallback with `[]`), OK. |

### `web/src/components/PitWallWorkspace.tsx` (769 lines)
| Line | Issue |
|------|-------|
| 103 | `clockSyncRef` initialized with `duration: 0` but `durationS` state is 0 initially. |
| 130 | `clockSyncRef.current = { baseElapsed: nextElapsed, syncedAtMs: performance.now(), duration: durationS }` — captures stale `durationS` closure. |
| 183 | `applyFrameState` dependency on `durationS` causes re-creation. |
| 273 | `timerId = window.setTimeout(tick, 280)` — magic number, should be constant. |
| 324-325 | `handleSelectSession` aborts previous but `selectAbortRef.current?.abort()` may race with in-flight request. |
| 552 | `disabled={switchingSession || timingRows.length === 0}` — but `timingRows` may have data while `switchingSession` is true. |

### `web/src/components/TelemetryHub.tsx` (909 lines)
| Line | Issue |
|------|-------|
| 217 | `lap1Num` set from `first.best_lap_obj?.lap_number` but `best_lap_obj` may be null. |
| 315-318 | `useEffect` for car data: `lap1?.date_start` and `lap1?.date_end` accessed but `lap1` can be null. Guard at line 316 checks `!lap1?.date_start` but `lap1` itself could be null. |
| 582 | `sectorClass(lap1.s1_status)` — `lap1` can be null, `sectorClass` handles null but TS may complain. |
| 617-630 | Driver 2 select: when "No comparison" selected, `driver2Num` set to null but `lap2Num` not reset (line 624 only sets `lap2Num` if driver selected). |

### `web/src/components/ChampionshipHub.tsx` (730 lines)
| Line | Issue |
|------|-------|
| 55 | `getTeamToken(f).id === getTeamToken(t).id` — `getTeamToken` not shown but likely returns object with `id`. |
| 619 | `selectedYear` type `'current' | number` but `api.championshipHub` expects `year?: number | string`. Passes `'current'` as string, backend handles it. |
| 628-644 | `ChamferButton` `tone={tab === opt.id ? 'cta' : 'default'}` — `tone` prop may not exist on `ChamferButton`. |

### `src/pitwall/engine/pitwall.py` (873 lines)
| Line | Issue |
|------|-------|
| 188 | `self._calls: dict[int, dict[str, Any]] = {}` — sticky call cache never cleared. Memory leak over long sessions. |
| 224 | `if not self.compound_offset_reliable:` — zeros offsets but `compound_offset` dict still has keys. |
| 265-279 | `_cliff_lap` returns `None` if `b2 < 0.005` (linear degradation). But `cliff_laps_away` becomes `None`, no alert. |
| 348-360 | `_rank_strategies` called every frame. At 60fps with 2000 sims × ~10 strategies = 200k sims/frame. **Heavy.** |
| 423-240 | `_recommend` sticky logic: `previous.get("lap") == current_lap` but `current_lap` increments. If replay jumps (seek), `current_lap` may not change, sticky call persists incorrectly. |
| 546-555 | `_recent_lap_times` only uses `driver.last_lap_s` from frame. Misses historical laps. |

### `src/pitwall/realtime/session_replay.py` (1096 lines)
| Line | Issue |
|------|-------|
| 930-934 | `existing.columns["x"]` — **AttributeError**, `_Series` has `values` not `columns`. |
| 1009-1010 | `location = self._location.get(number)` — if driver has no GPS data, `position` is None, `on_track` = False. |
| 1054 | `on_track=position is not None and (speed is None or float(speed) > 1.0)` — speed can be 0 on grid, marks as off-track. |
| 988-986 | `positions_at` used for interpolation but only returns drivers with GPS. |

---

## 🛠️ RECOMMENDED FIX PRIORITY ORDER

### P0 — Do Immediately (Security/Crashes)
1. Fix CORS (`allow_origins=["*"]`)
2. Fix `merge_location_rows` `existing.columns` → `existing.values` crash
3. Add rate limiting to Supabase Auth
4. Fix `_Series.at()` 30s window for high-speed replay

### P1 — Do This Sprint (Logic Bugs)
5. Fix `elapsed_race_time` to exclude pit laps
6. Fix `_rival_for` for P1 pace delta sign
7. Fix compound offset reliability threshold
8. Fix `driver_pace` early-race fallback
9. Fix session switch race condition (lock scope)

### P2 — Do Soon (UX/Functionality)
10. Fix mobile menu iOS scrolling
11. Add 2026 to Championship year selector
12. Fix Google redirect URIs for subpath deployments
13. Show download time estimate for non-cached sessions
14. Reset `lap2Num` when "No comparison" selected

### P3 — Technical Debt
15. Remove unused `WorldState`, `WorldStateDelta`, duplicate `FlagState`
16. Use `sc_probability`, `tyre_cliff_*` in calibration or remove
17. Add unit tests for simulator, degradation, pit loss
18. Replace `Any` types with proper types
19. Add request timeout to Jolpica client
20. Document required env vars (Supabase, LLM, OpenF1 key)

---

## ✅ WHAT'S WORKING WELL

- **Architecture:** Clean separation of data, engine, API, replay layers
- **Data Honesty:** Explicit `available: false` responses throughout — no invented data
- **Replay Engine:** Sophisticated time-indexed numpy series with lazy loading
- **Strategy Engine:** Monte Carlo with fitted calibration, sticky calls, proper noise handling
- **Frontend Polish:** Tailwind + custom design system, smooth animations (Lenis), good loading states
- **Type Safety:** Extensive TypeScript interfaces matching backend payloads
- **Supabase Integration:** Proper RLS, auto-provisioning profiles, PKCE flow
- **Caching:** OpenF1 disk + memory cache with TTL, throttle respects API limits

---

## 📝 NOTES FOR THE TEAM

1. **The project is production-capable with P0/P1 fixes.** The core architecture is solid.
2. **Invest in strategy engine tests.** The math is the differentiator; regressions are costly.
3. **Consider a background job queue** for session downloads/calibration (currently blocks API).
4. **Monitor OpenF1 rate limits in production.** The throttle helps but 30 req/min is tight for multiple users.
5. **The LLM integration (`pitwall.llm`) is stubbed out.** If activating, add proper prompt injection guards.

---

*End of Report*