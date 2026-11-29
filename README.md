# PitWall

A Formula 1 race strategy, telemetry, and championship companion built on real session data (OpenF1, FastF1, and Jolpica), paired with a 3D editorial web interface and optional Supabase user profiles.

[![CI](https://github.com/abhinav4001/PITWALL/actions/workflows/ci.yml/badge.svg)](https://github.com/abhinav4001/PITWALL/actions/workflows/ci.yml)

## Screenshots

<!-- Add your screenshots below (e.g. place images in docs/images/ and update the paths) -->

| Home & Next Race | Telemetry & Tyre Strategy |
|---|---|
| ![Home](docs/images/home.png) | ![Telemetry](docs/images/telemetry.png) |

| Championship Hub | Paddock Profile |
|---|---|
| ![Championship](docs/images/championship.png) | ![Profile](docs/images/profile.png) |

## What it does

- **Next Race & Race Week** - Upcoming Grand Prix countdown, 3D circuit outline, weekend schedule, paddock brief, and 2026 season calendar.
- **Telemetry & Replay** - Session explorer across race weekends with car telemetry (speed, throttle, brake, gear, RPM, DRS), track positions, and session replay controls.
- **Tyre Strategy** - Compound tracking, stint history, lap-by-lap degradation curves, pit-loss modelling, and ranked stop plans built from fitted circuit calibration bundles.
- **Comms & Weather** - Team radio audio playback, race control messages, and track/air weather conditions.
- **Championship Hub** - 2026 drivers' and constructors' standings with title scenarios computed from published points.
- **Paddock Profile (Supabase Auth)** - Sign in with email/password or Google, and save your display name, favorite team, and constructor-grouped favorite driver across the 2026 grid.

## Data sources

| Data | Source |
|---|---|
| Session telemetry, timing, tyres, weather & radio | OpenF1 API & cached session packs |
| Circuit outlines & lap calibration | FastF1 / OpenF1 circuit data |
| Season calendar & championship standings | Jolpica F1 API & 2026 season figures |
| User accounts & profile preferences | Supabase Auth & `public.profiles` (RLS enabled) |

## Requirements

- Python 3.11+
- Node.js 20.19+ (or 22.12+)
- npm

## Quick start

### 1. Backend

From the project root:

```bash
python -m venv .venv
```

Windows (PowerShell):

```powershell
.venv\Scripts\Activate.ps1
```

macOS / Linux:

```bash
source .venv/bin/activate
```

Install and run:

```bash
pip install -e ".[dev]"
python -m uvicorn pitwall.api.app:app --port 8111
```

The API runs at `http://localhost:8111`.

### 2. Frontend

In a second terminal:

```bash
cd web
npm install
npm run dev -- --port 5174
```

Open `http://localhost:5174`.

The frontend reads `VITE_API_BASE` (defaulting to `http://localhost:8000`). To point it at port `8111` and enable Supabase Auth, create `web/.env.local`:

```dotenv
VITE_API_BASE=http://localhost:8111
VITE_SUPABASE_URL=your-supabase-project-url
VITE_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
```

### 3. Supabase profile setup (optional)

If you want user login and saved driver/team preferences, run [`supabase/schema.sql`](supabase/schema.sql) in the Supabase SQL Editor. It creates `public.profiles` with Row-Level Security (`auth.uid() = id`) and auto-provisions profiles on sign-up.

### 4. Replay & calibration data

Download a session pack for offline replay (for example, 2024 Austin session `9617`):

```bash
python scripts/download_session.py --session 9617
```

Strategy forecasts require a calibration bundle in `calibration/<circuit>/<year>.json`:

```bash
python scripts/calibrate_circuit.py --circuit Austin --year 2024 --session 9617
```

## Development

Run the checks:

```bash
ruff check .
pytest
npm --prefix web run build
```

CI runs `ruff check .` and `pytest` on every push and pull request.

## Project layout

```text
src/pitwall/
  api/          FastAPI app, REST endpoints and telemetry router
  data/         OpenF1, FastF1, Jolpica, circuits and session packs
  engine/       Strategy, tyre degradation, pit loss and championship models
  realtime/     Session replay and trigger evaluation
  eval/         Evaluation tooling
  llm/          Optional intent and insight layer
web/src/        React pit wall (Vite + Tailwind + Three.js)
supabase/       PostgreSQL schema & RLS policies for user profiles
scripts/        Session download, calibration and track outline scripts
calibration/    Fitted circuit bundles
tests/          Backend test suite
docs/           Architecture notes, measurements and verification log
```

## API

Useful backend endpoints:

```text
GET  /api/health
GET  /api/next-race
GET  /api/race-week/current
GET  /api/paddock-brief
GET  /api/calendar
GET  /api/sessions/current
GET  /api/circuits
GET  /api/outline/current
GET  /api/positions
GET  /api/telemetry
GET  /api/timing
GET  /api/strategies
GET  /api/weather
GET  /api/radio
GET  /api/messages
GET  /api/championship/hub
GET  /api/championship/drivers
GET  /api/championship/constructors
GET  /api/championship/scenarios
GET  /api/replay/sessions
POST /api/replay/select
```
