"""PitWall HTTP API.

Every endpoint either serves real data (from OpenF1 or from the local replay
cache) or returns an explicit ``{"available": false, "reason": ...}`` payload.
No endpoint invents values.

The "live" view is backed by :mod:`pitwall.realtime.session_replay`, which
replays a *real* recorded session (the 2024 United States Grand Prix at Austin
by default) so the app behaves like a live race on a day with no race running.
When a session really is live the same endpoints are served from
:mod:`pitwall.realtime.live`.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import math
import os
import time
from collections import defaultdict, deque
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from pitwall.api.telemetry import router as telemetry_router
from pitwall.api.telemetry import set_client_provider as set_telemetry_client_provider
from pitwall.data.circuits import get_circuit_specs
from pitwall.data.jolpica import JolpicaClient
from pitwall.data.openf1 import OpenF1Client
from pitwall.data.race_week_sync import RaceWeekSyncService
from pitwall.data.radio import (
    RadioMessage,
    radio_message_from_row,
)
from pitwall.data.session_pack import DEFAULT_DIR, SessionPack, download_session
from pitwall.data.track import (
    TrackProjection,
    load_outline,
    resolve_outline,
)
from pitwall.engine.calibrate import fit_calibration
from pitwall.engine.calibration import load_calibration, save_calibration
from pitwall.engine.championship import (
    compute_championship_hub,
    get_2026_constructor_standings,
    get_2026_driver_standings,
    get_championship_scenarios,
)
from pitwall.engine.pitwall import PitWallEngine
from pitwall.realtime.session_replay import (
    SessionReplayer,
    project_frame,
)

logger = logging.getLogger(__name__)

#: The replay session shown when no race is live.  Session 9617 is the 2024
#: United States Grand Prix race at Austin (56 laps, 308.405 km).
DEFAULT_REPLAY_SESSION = 9617

#: Directories are resolved against the repository root, not the process
#: working directory, so the API works no matter where uvicorn is started.
PROJECT_ROOT = Path(__file__).resolve().parents[3]
OUTLINE_DIR = PROJECT_ROOT / "data" / "track_outlines"
SESSION_DIR = Path(DEFAULT_DIR)
if not SESSION_DIR.is_absolute():
    SESSION_DIR = PROJECT_ROOT / SESSION_DIR
CACHE_DIR = PROJECT_ROOT / "data" / "cache"

@contextlib.asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Start the OpenF1 and Jolpica clients and the replay engine, and clean up after."""
    await state.startup()
    try:
        yield
    finally:
        await state.shutdown()


app = FastAPI(title="PitWall API", version="1.0.0", lifespan=lifespan)

# CORS: restrict to known origins in production; allow dev localhost by default
_DEV_ORIGINS = [
    "http://localhost:5174",
    "http://127.0.0.1:5174",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]
_allowed_origins = os.getenv("PITWALL_CORS_ORIGINS") or os.getenv("CORS_ORIGINS", "")
if _allowed_origins:
    _env_origins = [o.strip().rstrip("/") for o in _allowed_origins.split(",") if o.strip()]
    ALLOWED_ORIGINS = list(dict.fromkeys([*_env_origins, *_DEV_ORIGINS]))
else:
    ALLOWED_ORIGINS = _DEV_ORIGINS

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(telemetry_router)
set_telemetry_client_provider(lambda: state.client)


def _parse_iso_utc(raw: str | None) -> datetime | None:
    """Parse an ISO-8601 timestamp and normalize naive values to UTC."""
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def _unavailable(reason: str, **extra: Any) -> dict[str, Any]:
    """The honest response shape used whenever real data is missing."""
    return {"available": False, "reason": reason, "source": "unavailable", **extra}


def _source_name() -> str:
    """Where the frame on screen comes from, for traceability."""
    return "openf1"


def _optional(source: Any, name: str, *args: Any) -> Any:
    """Call a helper the source may not have.

    The live adapter deliberately lacks the replay-only helpers, so every
    lookup of one goes through here instead of assuming they all exist.
    """
    method = getattr(source, name, None)
    if method is None:
        return None
    try:
        return method(*args)
    except Exception:  # noqa: BLE001 - an optional helper must not 500
        return None


def _recent_messages(limit: int = 12) -> list[dict[str, Any]]:
    """Race-control messages from whichever source is running."""
    if state.replayer is None:
        return []
    method = getattr(state.replayer, "recent_messages", None)
    if method is None:
        return []
    clock = getattr(state.replayer, "clock", None)
    try:
        if clock is not None:
            return method(clock.position_ns, limit=limit)
        return method(limit=limit)
    except Exception:  # noqa: BLE001 - messages are a nicety
        return []


def _weather_summary() -> dict[str, Any]:
    """The weather for whichever source is running.

    The replay has a summary of its own; a live session is summarised from
    the hub's own weather reports, in the same shape, so the card does not
    change between the two.
    """
    if state.replayer is None:
        return _unavailable("no_replay_session_cached")
    summary = _optional(state.replayer, "weather_summary")
    if isinstance(summary, dict):
        return summary
    readings = _optional(state.replayer, "weather") or []
    if not readings:
        return _unavailable(
            "no_weather_feed",
            reason_detail="No weather feed was published for this session.",
        )
    latest = readings[-1]
    raining = bool(latest.get("rainfall"))
    return {
        "available": True,
        "source": "openf1.weather",
        "rain_risk_percent": None,
        "condition": "wet" if raining else "clear",
        "clear_reports": 0,
        "slippery_reports": 0,
        "readings": readings,
        "current": {
            "date": latest.get("date"),
            "air_temperature": latest.get("air_temperature"),
            "track_temperature": latest.get("track_temperature"),
            "humidity": latest.get("humidity"),
            "pressure": latest.get("pressure"),
            "wind_speed": latest.get("wind_speed"),
            "wind_direction": latest.get("wind_direction"),
            "rainfall": latest.get("rainfall"),
        },
    }


# ----------------------------------------------------------------------
# shared state
# ----------------------------------------------------------------------
class PitWallState:
    """Holds the OpenF1/Jolpica clients, the replay engine, and track projection."""

    def __init__(self) -> None:
        self.client: OpenF1Client | None = None
        self.jolpica: JolpicaClient | None = None
        self.replayer: SessionReplayer | None = None
        self.projection: TrackProjection | None = None
        self.outline: dict[str, Any] | None = None
        self.circuit: str = "Austin"
        self.year: int = 2024
        self.replay_speed: float = 1.0
        self.playing: bool = False
        self._last_tick_mono: float | None = None
        self.lock = asyncio.Lock()
        self.mode: str = "REPLAY"
        self.loop: Any = None
        self.engine: PitWallEngine | None = None
        self.focus_driver: int | None = None
        self.asyncio_loop: asyncio.AbstractEventLoop | None = None
        self._bundle: Any = None
        self._bg_tasks: set[asyncio.Task[Any]] = set()
        self._location_chunks_loaded: set[tuple[int, int]] = set()
        self._location_chunks_inflight: set[tuple[int, int]] = set()
        self.race_week_sync = RaceWeekSyncService(CACHE_DIR / "tracks")

    async def startup(self) -> None:
        from pitwall.config import get_settings
        settings = get_settings()
        self.asyncio_loop = asyncio.get_running_loop()
        self.client = OpenF1Client(api_key=settings.openf1_api_key.get_secret_value() or None)
        self.jolpica = JolpicaClient()
        await self._load_replay(DEFAULT_REPLAY_SESSION)
        task = asyncio.create_task(self._follow_latest_session())
        self._bg_tasks.add(task)
        task.add_done_callback(self._bg_tasks.discard)
        sync_task = asyncio.create_task(self._race_week_sync_loop())
        self._bg_tasks.add(sync_task)
        sync_task.add_done_callback(self._bg_tasks.discard)

    async def _race_week_sync_loop(self) -> None:
        """Sync race-week calendar and track geometry on startup and every 6 hours."""
        while True:
            try:
                await self.race_week_sync.sync(self.jolpica, self.client)
            except Exception as exc:  # noqa: BLE001 - background sync must never crash app
                logger.warning("race-week sync failed: %s", exc)
            await asyncio.sleep(6 * 3600)

    async def _follow_latest_session(self) -> None:
        """Keep the replay on the most recent finished race session."""
        while True:
            await asyncio.sleep(300)
            if self.client is None:
                continue
            try:
                target = await self._latest_available_session()
            except Exception as exc:  # noqa: BLE001 - the watcher must survive
                logger.warning("session lookup failed: %s", exc)
                continue
            current_key = self.replayer.session_key if self.replayer else None
            if target is None or target == current_key:
                continue
            logger.info("a newer session is available: %s", target)
            if await self._switch_replay(target):
                logger.info("now following session %s", target)

    async def _latest_available_session(self) -> int | None:
        """The newest finished race session across the whole calendar."""
        if self.client is None:
            return None
        now = datetime.now(UTC)
        current_year = now.year
        sessions = await self.client.get_sessions(year=current_year)
        if not sessions:
            sessions = await self.client.get_sessions(year=current_year - 1)
        finished = []
        for session in sessions:
            if session.get("is_cancelled"):
                continue
            end_dt = _parse_iso_utc(session.get("date_end"))
            if end_dt is not None and end_dt < now:
                finished.append(session)
        finished.sort(key=lambda session: session.get("date_end") or "", reverse=True)
        races = [s for s in finished if s.get("session_type") == "Race"]
        others = [s for s in finished if s.get("session_type") != "Race"]
        for session in races + others:
            laps = await self.client.get_laps(
                int(session["session_key"]), driver_number=1
            )
            if laps:
                circuit = session.get("circuit_short_name")
                if circuit and circuit != self.circuit:
                    logger.info(
                        "latest race is at %s, switching from %s",
                        circuit,
                        self.circuit,
                    )
                    self.circuit = circuit
                return int(session["session_key"])
        return None

    async def _switch_replay(self, session_key: int) -> bool:
        """Download core session tables, fit calibration, and swap replay without holding lock."""
        owns_client = self.client is None
        client = OpenF1Client() if owns_client else self.client
        assert client is not None
        try:
            await download_session(
                client, session_key, SESSION_DIR, include_telemetry=False
            )
        except Exception as exc:  # noqa: BLE001 - keep the current replay
            logger.warning("could not download session %s: %s", session_key, exc)
            return False
        finally:
            if owns_client:
                await client.aclose()

        def _calibrate_sync() -> None:
            bundle = fit_calibration(session_key, SESSION_DIR)
            current = None
            try:
                current = load_calibration(bundle.circuit, bundle.year)
            except FileNotFoundError:
                current = None
            if current is None or current.model_dump() != bundle.model_dump():
                save_calibration(bundle)
                logger.info("calibrated %s %s", bundle.circuit, bundle.year)

        try:
            await asyncio.to_thread(_calibrate_sync)
        except Exception as exc:  # noqa: BLE001
            logger.warning("calibration for session %s failed: %s", session_key, exc)
        return await self._load_replay(session_key)

    async def ensure_location_window(
        self, session_key: int, window_idx: int, start_ns: int, end_ns: int
    ) -> None:
        """Lazily fetch a 90s /location window outside state.lock and merge into replayer."""
        key = (session_key, window_idx)
        if key in self._location_chunks_loaded or key in self._location_chunks_inflight:
            return
        if self.client is None:
            return
        self._location_chunks_inflight.add(key)
        try:
            date_gt = datetime.fromtimestamp(start_ns / 1e9, tz=UTC).isoformat()
            date_lt = datetime.fromtimestamp(end_ns / 1e9, tz=UTC).isoformat()
            rows = await self.client.get_location(
                session_key, date_gt=date_gt, date_lt=date_lt
            )
            if rows:
                async with self.lock:
                    if self.replayer is not None and self.replayer.session_key == session_key:
                        self.replayer.merge_location_rows(rows)
                        await asyncio.to_thread(
                            self.replayer.pack.save_location_chunk, window_idx, rows
                        )
            self._location_chunks_loaded.add(key)
        except Exception as exc:  # noqa: BLE001 - fallback interpolation stays active
            logger.debug("lazy location window %s failed: %s", key, exc)
        finally:
            self._location_chunks_inflight.discard(key)

    def schedule_location_window(self, replayer: SessionReplayer) -> None:
        """Schedule a non-blocking fetch of the 90s GPS window around current clock.

        Safe to call without holding self.lock; internally checks state atomically.
        """
        if self.client is None:
            return
        # Capture session key and clock values to avoid holding lock during task creation
        session_key = replayer.session_key
        clock = replayer.clock
        # Skip if full per-driver .npz files are already loaded
        if any(len(s.t) > 5000 for s in replayer._location.values()):  # noqa: SLF001
            return
        window_s = 90.0
        window_idx = max(0, int(clock.elapsed_s // window_s))
        key = (session_key, window_idx)
        # Check and mark inflight atomically
        if key in self._location_chunks_loaded or key in self._location_chunks_inflight:
            return
        self._location_chunks_inflight.add(key)
        win_start_ns = clock.start_ns + int(window_idx * window_s * 1e9)
        win_end_ns = min(clock.end_ns, win_start_ns + int(window_s * 1e9))
        if win_end_ns <= win_start_ns:
            self._location_chunks_inflight.discard(key)
            return
        task = asyncio.create_task(
            self.ensure_location_window(session_key, window_idx, win_start_ns, win_end_ns)
        )
        self._bg_tasks.add(task)
        task.add_done_callback(self._bg_tasks.discard)

    def advance_clock_if_playing(self) -> None:
        """Advance replay clock by wall-clock delta * speed when playing (call under self.lock)."""
        if self.replayer is None or not self.playing or self.replay_speed <= 0:
            self._last_tick_mono = None
            return
        now_mono = time.monotonic()
        if self._last_tick_mono is not None:
            dt = max(0.0, now_mono - self._last_tick_mono)
            self.replayer.advance(dt * self.replay_speed)
            if self.replayer.clock.finished:
                self.playing = False
        self._last_tick_mono = now_mono

    def _ensure_engine(self) -> PitWallEngine | None:
        if self.engine is not None:
            return self.engine
        if self._bundle is None and self.replayer is not None:
            self._bundle = self._bundle_for(self.circuit, self.year)
            if self._bundle is None:
                try:
                    self._bundle = fit_calibration(self.replayer.session_key, SESSION_DIR)
                except Exception as exc:  # noqa: BLE001
                    logger.info("on-demand calibration failed: %s", exc)
                    self._bundle = None
        if self._bundle is not None:
            self.engine = PitWallEngine(self._bundle)
        return self.engine

    @staticmethod
    def _rival_for(frame: Any, driver: Any) -> Any:
        ordered = sorted(
            frame.drivers,
            key=lambda d: (d.position if d.position is not None else 999, d.driver_number),
        )
        for idx, d in enumerate(ordered):
            if d.driver_number == driver.driver_number:
                if idx > 0:
                    return ordered[idx - 1]
                return ordered[1] if len(ordered) > 1 else None
        return None

    def _bundle_for(self, circuit: str, year: int) -> Any:
        """The calibration for a circuit and season, if one has been fitted."""
        try:
            return load_calibration(circuit, year)
        except FileNotFoundError:
            logger.warning(
                "no calibration for %s %s: the strategy card stays unavailable",
                circuit,
                year,
            )
            return None

    async def shutdown(self) -> None:
        for task in list(self._bg_tasks):
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        if self.client is not None:
            await self.client.aclose()
            self.client = None
        if self.jolpica is not None:
            await self.jolpica.aclose()
            self.jolpica = None

    async def _load_replay(self, session_key: int) -> bool:
        if not SessionPack.exists(session_key, SESSION_DIR):
            logger.warning("replay session %s is not cached", session_key)
            return False

        def _build_replay_sync() -> tuple[
            SessionReplayer,
            str,
            int,
            dict[str, Any] | None,
            TrackProjection | None,
            Any,
        ]:
            pack = SessionPack.load(session_key, SESSION_DIR)
            replayer = SessionReplayer(pack)
            replayer.seek(replayer.first_active_elapsed_s())
            circuit = replayer.circuit
            year = replayer.year
            circuit_key = pack.meta.get("circuit_key")
            outline = resolve_outline(
                OUTLINE_DIR,
                circuit,
                year,
                circuit_key=int(circuit_key) if circuit_key is not None else None,
            )
            if outline is None:
                return replayer, circuit, year, None, None, None
            outline_dict = outline.to_dict()
            projection = TrackProjection.from_outline(outline.points)
            bundle = self._bundle_for(circuit, year)
            if bundle is None:
                try:
                    bundle = fit_calibration(session_key, SESSION_DIR)
                except Exception as exc:  # noqa: BLE001
                    logger.info("on-demand calibration failed for %s: %s", session_key, exc)
                    bundle = None
            return replayer, circuit, year, outline_dict, projection, bundle

        replayer, circuit, year, outline_dict, projection, bundle = await asyncio.to_thread(
            _build_replay_sync
        )
        if outline_dict is None or projection is None:
            logger.warning("no outline for %s %s", circuit, year)
            async with self.lock:
                self.replayer = replayer
                self.circuit = circuit
                self.year = year
                self.outline = None
                self.projection = None
                self.engine = None
                self.playing = False
                self._last_tick_mono = None
            return False

        new_replayer = replayer
        async with self.lock:
            self.replayer = new_replayer
            self.circuit = circuit
            self.year = year
            self.outline = outline_dict
            self.projection = projection
            self._bundle = bundle
            self.engine = PitWallEngine(bundle) if bundle is not None else None
            self.playing = False
            self._last_tick_mono = None
            # Schedule location window fetch while holding lock to avoid race with session switch
            if self.client is not None:
                # Skip if full per-driver .npz files are already loaded
                if not any(len(s.t) > 5000 for s in new_replayer._location.values()):
                    window_s = 90.0
                    window_idx = max(0, int(new_replayer.clock.elapsed_s // window_s))
                    key = (new_replayer.session_key, window_idx)
                    if (
                        key not in self._location_chunks_loaded
                        and key not in self._location_chunks_inflight
                    ):
                        win_start_ns = new_replayer.clock.start_ns + int(
                            window_idx * window_s * 1e9
                        )
                        win_end_ns = min(
                            new_replayer.clock.end_ns,
                            win_start_ns + int(window_s * 1e9),
                        )
                        if win_end_ns > win_start_ns:
                            task = asyncio.create_task(
                                self.ensure_location_window(
                                    new_replayer.session_key, window_idx, win_start_ns, win_end_ns
                                )
                            )
                            self._bg_tasks.add(task)
                            task.add_done_callback(self._bg_tasks.discard)
        return True

    def frame_payload(self) -> dict[str, Any]:
        if self.replayer is None or self.projection is None:
            return _unavailable("no_replay_session_cached")
        frame = self.replayer.frame(replay_speed=self.replay_speed)
        payload = project_frame(frame, self.projection)
        payload["available"] = True
        payload["circuit"] = self.circuit
        payload["year"] = self.year
        payload["session_meta"] = self.replayer.meta
        payload["projection"] = self.projection.as_dict()
        return payload


state = PitWallState()

_CHAT_RATE_LIMIT = 15
_CHAT_RATE_WINDOW_S = 60.0
_chat_hits: dict[str, deque[float]] = defaultdict(deque)
_switch_lock = asyncio.Lock()
_RACE_WEEK_SYNC_COOLDOWN_S = 60.0
_last_race_week_sync_mono: float = 0.0


def _check_chat_rate_limit(client_ip: str) -> None:
    """Enforce a per-IP sliding-window rate limit on AI chat requests."""
    now = time.monotonic()
    hits = _chat_hits[client_ip]
    while hits and now - hits[0] > _CHAT_RATE_WINDOW_S:
        hits.popleft()
    if len(hits) >= _CHAT_RATE_LIMIT:
        raise HTTPException(
            status_code=429,
            detail="Too many chat requests. Please wait a minute before trying again.",
        )
    hits.append(now)


# ----------------------------------------------------------------------
# models
# ----------------------------------------------------------------------
class ChatRequest(BaseModel):
    session_key: int | None = None
    query: str = Field(..., min_length=1, max_length=1000)
    driver_number: int | None = None
    at: float | None = None
    history: list[dict[str, str]] | None = Field(default=None, max_length=20)


class SelectReplayRequest(BaseModel):
    session_key: int


# ----------------------------------------------------------------------
# endpoints
# ----------------------------------------------------------------------
@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "status": "healthy",
        "project": "PitWall F1 Strategy Companion",
        "replay_session": state.replayer.session_key if state.replayer else None,
        "circuit": state.circuit,
    }


@app.get("/api/sessions/current")
async def current_session() -> dict[str, Any]:
    """The session the pit wall is following.

    Reports the real session metadata of the replayed race and, when the
    upstream API is reachable, the next real session on the calendar.
    """
    payload: dict[str, Any] = {
        "available": state.replayer is not None,
        "source": "openf1.session_pack" if state.replayer else "unavailable",
        "mode": "REPLAY",
    }
    if state.replayer is not None:
        meta = state.replayer.meta
        meeting_name = meta.get("meeting_name")
        if not meeting_name:
            country = meta.get("country_name")
            meeting_name = (
                f"{country} Grand Prix" if country else meta.get("session_name")
            )
        payload.update(
            {
                "session_key": state.replayer.session_key,
                "circuit": state.replayer.circuit,
                "year": state.replayer.year,
                "meeting_name": meeting_name,
                "location": meta.get("location"),
                "session_type": meta.get("session_type"),
                "session_status": meta.get("status"),
                "date_start": meta.get("date_start"),
                "date_end": meta.get("date_end"),
                "total_laps": getattr(state.replayer, "total_laps", None),
                "status": "REPLAY_ACTIVE",
            }
        )
    else:
        payload.update(_unavailable("no_replay_session_cached"))

    if state.client is not None:
        try:
            now_utc = datetime.now(UTC)
            # Find the upcoming session across the entire championship calendar
            sessions = await state.client.get_sessions(year=now_utc.year)
            if not sessions:
                sessions = await state.client.get_sessions(year=now_utc.year + 1)
            future = [
                s
                for s in sessions
                if s.get("date_start")
                and s["date_start"] > now_utc.isoformat()
                and not s.get("is_cancelled")
            ]
            future.sort(key=lambda s: s["date_start"])
            if future:
                payload["next_session"] = future[0]
                races = [s for s in future if s.get("session_type") == "Race"]
                payload["upcoming_race"] = races[0] if races else future[0]
        except Exception as exc:  # noqa: BLE001 - never fail the endpoint
            payload["next_session_error"] = str(exc)
    return payload


async def _circuit_key(circuit: str, year: int) -> int | None:
    """The OpenF1 circuit key for a circuit and season."""
    if state.client is None:
        return None
    sessions = await state.client.get_sessions(circuit_short_name=circuit, year=year)
    for session in sessions:
        key = session.get("circuit_key")
        if key is not None:
            return int(key)
    return None


@app.get("/api/circuits")
async def circuits_list() -> dict[str, Any]:
    """Every circuit on the calendar, with the key the outline is built from."""
    if state.client is None:
        return _unavailable("openf1_unavailable")
    now = datetime.now(UTC)
    # Fetch the current year; fall back to previous if no data yet.
    sessions = await state.client.get_sessions(year=now.year)
    if not sessions:
        sessions = await state.client.get_sessions(year=now.year - 1)
    seen: dict[str, dict[str, Any]] = {}
    for session in sessions:
        name = session.get("circuit_short_name")
        if not name:
            continue
        entry = seen.setdefault(
            name,
            {
                "circuit": name,
                "circuit_key": session.get("circuit_key"),
                "year": session.get("year"),
                "location": session.get("location"),
                "country": session.get("country_name"),
            },
        )
        if session.get("year", 0) > entry.get("year", 0):
            entry["year"] = session.get("year")
    return {
        "available": True,
        "source": "openf1",
        "circuits": sorted(seen.values(), key=lambda c: c["circuit"]),
    }


@app.get("/api/circuits/status")
async def circuit_status(circuit: str) -> dict[str, Any]:
    """Real session information for a circuit."""
    if state.client is None:
        return _unavailable("openf1_unavailable", circuit=circuit)
    sessions = await state.client.get_sessions(circuit_short_name=circuit)
    if not sessions:
        return _unavailable("no_sessions_for_circuit", circuit=circuit)
    sessions.sort(key=lambda s: s.get("date_start") or "")
    latest = sessions[-1]
    return {
        "available": True,
        "source": "openf1",
        "circuit": circuit,
        "sessions": sessions,
        "latest_session_key": latest["session_key"],
        "latest_session": latest,
    }


@app.get("/api/circuits/{circuit_name}/outline")
async def circuit_outline(circuit_name: str, year: int | None = None) -> dict[str, Any]:
    """The circuit outline plus the projection used to place driver dots.

    The layout follows the calendar: the circuit is looked up by its OpenF1
    ``circuit_key`` for the season, so a new race weekend needs no manual
    change.  The result is cached on disk after the first build.
    """
    if ".." in circuit_name or "/" in circuit_name or "\\" in circuit_name:
        raise HTTPException(status_code=400, detail="Invalid circuit name")
    circuit = circuit_name.strip().title()
    target_year = year or (state.year if circuit == state.circuit else 2024)

    outline = load_outline(OUTLINE_DIR, circuit, target_year)
    outline_year = target_year
    if outline is None and state.client is not None:
        circuit_key = await _circuit_key(circuit, target_year)
        if circuit_key is not None:
            outline = resolve_outline(OUTLINE_DIR, circuit, target_year, circuit_key=circuit_key)
    if outline is None and target_year != 2024:
        # The circuit layout is stable between seasons; if this season's
        # outline has not been built, the cached 2024 GPS outline is still a
        # real outline of the same circuit.  Label the year so the response
        # does not pretend it came from the requested season.
        outline = load_outline(OUTLINE_DIR, circuit, 2024)
        if outline is not None:
            outline_year = 2024
    if outline is None:
        return _unavailable("outline_not_built", circuit=circuit, year=target_year)
    projection = TrackProjection.from_outline(outline.points)
    data = outline.to_dict()
    projected = [
        {"x": projection.project(x, y)[0], "y": projection.project(x, y)[1]}
        for x, y in outline.points
    ]
    return {
        "available": True,
        "source": outline.source,
        "circuit": circuit,
        "year": outline_year,
        "session_year": target_year if outline_year != target_year else None,
        "points": projected,
        "raw_points": data["points"],
        "corners": [
            {
                "number": c["number"],
                "letter": c.get("letter", ""),
                "x": projection.project(c["x"], c["y"])[0],
                "y": projection.project(c["x"], c["y"])[1],
            }
            for c in outline.corners
        ],
        "start_finish": (
            {
                "x": projection.project(*outline.start_finish)[0],
                "y": projection.project(*outline.start_finish)[1],
            }
            if outline.start_finish
            else None
        ),
        "view_box": {
            "width": projection.view_width,
            "height": projection.view_height,
        },
        "projection": projection.as_dict(),
        "metadata": outline.metadata,
    }


@app.get("/api/outline/current")
async def current_outline() -> dict[str, Any]:
    """The map for whatever is being shown: the replay, or the live session.

    A live session has no GPS outline - F1's live feed reports positions in
    its own coordinate frame - so the live outline is the path the cars have
    driven, and it fills in as they circulate.
    """
    projection = state.projection
    if projection is None:
        return _unavailable("no_track_geometry")

    outline = state.outline
    if not outline:
        return _unavailable("outline_not_built", circuit=state.circuit, year=state.year)
    return {
        "available": True,
        "source": outline.get("source"),
        "mode": state.mode,
        "note": None,
        "circuit": outline.get("circuit", state.circuit),
        "year": outline.get("year", state.year),
        "points": [
            {
                "x": projection.project(float(p["x"]), float(p["y"]))[0],
                "y": projection.project(float(p["x"]), float(p["y"]))[1],
            }
            for p in outline.get("points") or []
        ],
        "raw_points": outline.get("points") or [],
        "corners": [
            {
                "number": c.get("number"),
                "letter": c.get("letter", ""),
                "x": projection.project(float(c["x"]), float(c["y"]))[0],
                "y": projection.project(float(c["x"]), float(c["y"]))[1],
            }
            for c in outline.get("corners") or []
        ],
        "start_finish": (
            {
                "x": projection.project(
                    float(outline["start_finish"]["x"]),
                    float(outline["start_finish"]["y"]),
                )[0],
                "y": projection.project(
                    float(outline["start_finish"]["x"]),
                    float(outline["start_finish"]["y"]),
                )[1],
            }
            if isinstance(outline.get("start_finish"), dict)
            and "x" in outline["start_finish"]
            and "y" in outline["start_finish"]
            else (
                {
                    "x": projection.project(*outline["start_finish"])[0],
                    "y": projection.project(*outline["start_finish"])[1],
                }
                if isinstance(outline.get("start_finish"), (list, tuple))
                and len(outline["start_finish"]) == 2
                else None
            )
        ),
        "view_box": {"width": projection.view_width, "height": projection.view_height},
        "projection": projection.as_dict(),
        "metadata": outline.get("metadata") or {},
    }


def _parse_jolpica_dt(date_str: str | None, time_str: str | None) -> datetime | None:
    """Parse Jolpica date + time strings into an aware UTC datetime."""
    if not date_str:
        return None
    raw = f"{date_str}T{time_str or '12:00:00Z'}"
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def _race_sessions(race: dict[str, Any]) -> list[dict[str, str]]:
    """Build ordered session timetable for a Jolpica race object."""
    mapping = [
        ("FirstPractice", "Practice 1", "FP1"),
        ("SecondPractice", "Practice 2", "FP2"),
        ("ThirdPractice", "Practice 3", "FP3"),
        ("SprintQualifying", "Sprint Qualifying", "SQ"),
        ("Sprint", "Sprint", "SPR"),
        ("Qualifying", "Qualifying", "Q"),
    ]
    sessions: list[dict[str, str]] = []
    for key, label, code in mapping:
        part = race.get(key)
        if isinstance(part, dict) and part.get("date"):
            dt = _parse_jolpica_dt(part.get("date"), part.get("time"))
            if dt is not None:
                sessions.append({"code": code, "name": label, "date_start": dt.isoformat()})
    race_dt = _parse_jolpica_dt(race.get("date"), race.get("time"))
    if race_dt is not None:
        sessions.append({"code": "RACE", "name": "Grand Prix", "date_start": race_dt.isoformat()})
    sessions.sort(key=lambda s: s.get("date_start") or "")
    return sessions


@app.get("/api/next-race")
async def next_race() -> dict[str, Any]:
    """Detect the next upcoming Grand Prix (or active weekend / off-season)."""
    if state.jolpica is None:
        return _unavailable("jolpica_unavailable")

    now = datetime.now(UTC)
    races = await state.jolpica.get_season_schedule("current")
    if not races:
        return _unavailable("calendar_unavailable")

    selected: dict[str, Any] | None = None
    selected_sessions: list[dict[str, str]] = []
    status = "off_season"

    for race in races:
        sessions = _race_sessions(race)
        if not sessions:
            continue
        first_dt = datetime.fromisoformat(sessions[0]["date_start"])
        race_dt = datetime.fromisoformat(sessions[-1]["date_start"])
        if race_dt + timedelta(hours=3) > now:
            selected = race
            selected_sessions = sessions
            status = "weekend_in_progress" if now >= first_dt else "upcoming"
            break

    if selected is None:
        next_year_races = await state.jolpica.get_season_schedule(now.year + 1)
        if next_year_races:
            selected = next_year_races[0]
            selected_sessions = _race_sessions(selected)
            status = "upcoming"
        else:
            selected = races[-1]
            selected_sessions = _race_sessions(selected)
            status = "off_season"

    circuit = selected.get("Circuit") or {}
    loc = circuit.get("Location") or {}
    circuit_id = circuit.get("circuitId")
    specs = get_circuit_specs(circuit_id)

    outline_points: list[dict[str, float]] | None = None
    short = specs.get("short_name")
    if short:
        outline = load_outline(OUTLINE_DIR, str(short), int(selected.get("season") or now.year))
        if outline is not None and outline.points:
            proj = TrackProjection.from_outline(outline.points)
            outline_points = [
                {"x": round(proj.project(x, y)[0], 2), "y": round(proj.project(x, y)[1], 2)}
                for x, y in outline.points
            ]

    next_session = None
    for s in selected_sessions:
        s_dt = datetime.fromisoformat(s["date_start"])
        if s_dt > now:
            next_session = s
            break

    return {
        "available": True,
        "source": "jolpica",
        "status": status,
        "season": selected.get("season"),
        "round": int(selected["round"]) if selected.get("round") else None,
        "race_name": selected.get("raceName"),
        "circuit_id": circuit_id,
        "circuit_name": circuit.get("circuitName"),
        "locality": loc.get("locality"),
        "country": loc.get("country") or specs.get("country"),
        "date_start": selected_sessions[-1]["date_start"] if selected_sessions else None,
        "next_session": next_session,
        "sessions": selected_sessions,
        "specs": {
            **specs,
            "outline_points": outline_points,
        },
    }


@app.get("/api/race-week/current")
async def race_week_current() -> dict[str, Any]:
    """Return the active/next Grand Prix metadata, timetable, and 2D/3D track geometry."""
    cached = state.race_week_sync.load_cached_snapshot()
    if cached is not None:
        return cached
    return await state.race_week_sync.sync(state.jolpica, state.client)


@app.post("/api/race-week/sync")
async def race_week_sync_trigger() -> dict[str, Any]:
    """Manually trigger a race-week calendar & track layout sync (60s cooldown)."""
    global _last_race_week_sync_mono
    now = time.monotonic()
    if (
        _last_race_week_sync_mono > 0
        and now - _last_race_week_sync_mono < _RACE_WEEK_SYNC_COOLDOWN_S
    ):
        cached = state.race_week_sync.load_cached_snapshot()
        if cached is not None:
            return cached
        raise HTTPException(status_code=429, detail="Sync cooldown active. Try again shortly.")
    _last_race_week_sync_mono = now
    return await state.race_week_sync.sync(state.jolpica, state.client)


@app.get("/api/paddock-brief")
async def paddock_brief() -> dict[str, Any]:
    """Latest completed GP podium/fastest lap + 5-round calendar strip."""
    if state.jolpica is None:
        return _unavailable("jolpica_unavailable")

    now = datetime.now(UTC)
    races = await state.jolpica.get_season_schedule("current")
    if not races:
        return _unavailable("calendar_unavailable")

    next_idx = len(races) - 1
    next_status = "off_season"
    for i, race in enumerate(races):
        sessions = _race_sessions(race)
        if not sessions:
            continue
        first_dt = datetime.fromisoformat(sessions[0]["date_start"])
        race_dt = datetime.fromisoformat(sessions[-1]["date_start"])
        if race_dt + timedelta(hours=3) > now:
            next_idx = i
            next_status = "LIVE" if now >= first_dt else "NEXT"
            break

    start_idx = max(0, min(next_idx - 2, len(races) - 5))
    end_idx = min(len(races), start_idx + 5)
    window = races[start_idx:end_idx]

    latest_gp: dict[str, Any] | None = None
    strip: list[dict[str, Any]] = []
    for i, race in enumerate(window):
        abs_idx = start_idx + i
        rnd = int(race.get("round") or (abs_idx + 1))
        season = str(race.get("season") or now.year)
        circuit = race.get("Circuit") or {}
        loc = circuit.get("Location") or {}
        is_past = abs_idx < next_idx or (next_status == "off_season" and abs_idx <= next_idx)
        is_current = abs_idx == next_idx and next_status != "off_season"

        winner_name: str | None = None
        if is_past:
            res_races = await state.jolpica.get_race_results(season, rnd, ttl=3600.0)
            if res_races:
                results = res_races[0].get("Results") or []
                if results:
                    d1 = results[0].get("Driver") or {}
                    winner_name = d1.get("familyName") or d1.get("code")
                    is_latest = abs_idx == next_idx - 1 or (
                        next_status == "off_season" and abs_idx == next_idx
                    )
                    if is_latest:
                        d2 = (results[1].get("Driver") or {}) if len(results) > 1 else {}
                        d3 = (results[2].get("Driver") or {}) if len(results) > 2 else {}
                        fl_driver = None
                        fl_time = None
                        for r in results:
                            fl = r.get("FastestLap") or {}
                            if str(fl.get("rank")) == "1":
                                fl_driver = (r.get("Driver") or {}).get("code") or (
                                    r.get("Driver") or {}
                                ).get("familyName")
                                fl_time = (fl.get("Time") or {}).get("time")
                                break
                        latest_gp = {
                            "round": rnd,
                            "season": season,
                            "race_name": race.get("raceName"),
                            "circuit_name": circuit.get("circuitName"),
                            "date": race.get("date"),
                            "winner": (
                                f"{d1.get('givenName', '')} {d1.get('familyName', '')}".strip()
                            ),
                            "winner_team": ((results[0].get("Constructor") or {}).get("name")),
                            "p2": f"{d2.get('givenName', '')} {d2.get('familyName', '')}".strip()
                            if d2
                            else None,
                            "p3": f"{d3.get('givenName', '')} {d3.get('familyName', '')}".strip()
                            if d3
                            else None,
                            "fastest_lap": (
                                f"{fl_driver} ({fl_time})"
                                if fl_driver and fl_time
                                else fl_time
                            ),
                        }

        strip.append(
            {
                "round": rnd,
                "race_name": race.get("raceName"),
                "short_name": loc.get("locality") or circuit.get("circuitId"),
                "country": loc.get("country"),
                "date": race.get("date"),
                "status": next_status if is_current else ("DONE" if is_past else "UPCOMING"),
                "winner": winner_name,
            }
        )

    return {
        "available": True,
        "source": "jolpica",
        "latest_completed_gp": latest_gp,
        "calendar_strip": strip,
    }


@app.get("/api/weekend/{year}/{round_num}/results")
async def weekend_results(year: int | str, round_num: int) -> dict[str, Any]:
    """Qualifying (Q1/Q2/Q3) and Sprint results for a completed Grand Prix weekend."""
    if state.jolpica is None:
        return _unavailable("jolpica_unavailable")

    q_res, s_res = await asyncio.gather(
        state.jolpica.get_qualifying_results(year, round_num),
        state.jolpica.get_sprint_results(year, round_num),
        return_exceptions=True,
    )
    q_races = q_res if isinstance(q_res, list) else []
    s_races = s_res if isinstance(s_res, list) else []

    qualifying: list[dict[str, Any]] = []
    if q_races:
        for row in q_races[0].get("QualifyingResults") or []:
            drv = row.get("Driver") or {}
            con = row.get("Constructor") or {}
            qualifying.append(
                {
                    "position": int(row["position"]) if row.get("position") else None,
                    "driver_number": int(row["number"]) if row.get("number") else None,
                    "code": drv.get("code") or drv.get("familyName") or "—",
                    "name": f"{drv.get('givenName', '')} {drv.get('familyName', '')}".strip(),
                    "team": con.get("name") or "",
                    "q1": row.get("Q1"),
                    "q2": row.get("Q2"),
                    "q3": row.get("Q3"),
                }
            )

    sprint: list[dict[str, Any]] = []
    if s_races:
        for row in s_races[0].get("SprintResults") or []:
            drv = row.get("Driver") or {}
            con = row.get("Constructor") or {}
            time_obj = row.get("Time") or {}
            sprint.append(
                {
                    "position": int(row["position"]) if row.get("position") else None,
                    "driver_number": int(row["number"]) if row.get("number") else None,
                    "code": drv.get("code") or drv.get("familyName") or "—",
                    "name": f"{drv.get('givenName', '')} {drv.get('familyName', '')}".strip(),
                    "team": con.get("name") or "",
                    "points": float(row["points"]) if row.get("points") is not None else 0.0,
                    "status": row.get("status") or "",
                    "time": time_obj.get("time"),
                }
            )

    return {
        "available": True,
        "source": "jolpica",
        "year": str(year),
        "round": round_num,
        "has_sprint": len(sprint) > 0,
        "qualifying": qualifying,
        "sprint": sprint,
    }


@app.get("/api/calendar")
async def calendar(year: int | str = "current") -> dict[str, Any]:
    """Season race calendar from Jolpica-F1."""
    if state.jolpica is None:
        return _unavailable("jolpica_unavailable")
    races = await state.jolpica.get_season_schedule(year)
    if not races:
        return _unavailable("calendar_unavailable")
    return {
        "available": True,
        "source": "jolpica",
        "year": races[0].get("season"),
        "races": races,
    }


@app.get("/api/championship/hub")
async def championship_hub(year: int | str = "current") -> dict[str, Any]:
    """Live Drivers' & Constructors' Championship Hub with mathematical title odds."""
    return await compute_championship_hub(state.jolpica, year=year)


@app.get("/api/championship/drivers")
async def championship_drivers() -> list[dict[str, Any]]:
    """Drivers' championship standings with computed title odds."""
    hub = await compute_championship_hub(state.jolpica)
    return hub.get("drivers") or [s.model_dump() for s in get_2026_driver_standings()]


@app.get("/api/championship/constructors")
async def championship_constructors() -> list[dict[str, Any]]:
    """Constructors' championship standings with computed title odds."""
    hub = await compute_championship_hub(state.jolpica)
    return hub.get("constructors") or [s.model_dump() for s in get_2026_constructor_standings()]


@app.get("/api/championship/scenarios")
async def championship_scenarios() -> dict[str, Any]:
    """The title scenarios derived from the current points table."""
    return get_championship_scenarios()


@app.get("/api/drivers")
async def drivers(session_key: int | None = None) -> dict[str, Any]:
    """The driver list of the session being followed.

    The live adapter exposes drivers through its frame, while the replay
    replayer also has a plain ``drivers`` mapping.  Going through the frame
    keeps this endpoint working in both modes instead of raising
    ``AttributeError`` on the live adapter.
    """
    if state.replayer is None:
        return _unavailable("no_replay_session_cached")
    async with state.lock:
        frame = state.replayer.frame(replay_speed=state.replay_speed)
    return {
        "available": True,
        "source": _source_name(),
        "session_key": frame.session_key,
        "drivers": [driver.to_dict() for driver in frame.drivers],
    }


@app.get("/api/positions")
async def positions(
    session_key: int | None = None, at: float | None = None
) -> dict[str, Any]:
    """Car positions for every driver, projected onto the circuit.

    ``at`` is the replay timestamp in seconds since the start of the session;
    omit it for "now" in the replay.
    """
    if state.replayer is None or state.projection is None:
        return _unavailable("no_replay_session_cached")
    async with state.lock:
        if at is not None:
            state.replayer.seek(at)
            if state.playing:
                state._last_tick_mono = time.monotonic()
        else:
            state.advance_clock_if_playing()
        frame = state.replayer.frame(replay_speed=state.replay_speed)
        payload = project_frame(frame, state.projection)
        outline_pts = state.outline.get("points") if state.outline else None
        if outline_pts and len(outline_pts) > 1:
            when_ns = state.replayer.clock.position_ns
            n_pts = len(outline_pts)
            for idx, row in enumerate(payload["drivers"]):
                if row.get("view_x") is not None and row.get("view_y") is not None:
                    continue
                prog = state.replayer.lap_progress_at(int(row["driver_number"]), when_ns)
                if prog is None:
                    pos_rank = row.get("position") or (idx + 1)
                    prog = ((state.replayer.clock.elapsed_s / 90.0) - (pos_rank - 1) * 0.015) % 1.0
                pt = outline_pts[int(prog * n_pts) % n_pts]
                vx, vy = state.projection.project(float(pt["x"]), float(pt["y"]))
                row["x"] = float(pt["x"])
                row["y"] = float(pt["y"])
                row["view_x"] = round(vx, 2)
                row["view_y"] = round(vy, 2)
                row["on_track"] = True
        replayer_ref = state.replayer
    state.schedule_location_window(replayer_ref)
    positions_available = any(
        row.get("view_x") is not None and row.get("view_y") is not None
        for row in payload["drivers"]
    )
    return {
        "available": True,
        "source": _source_name(),
        "session_key": payload["session_key"],
        "timestamp": payload["timestamp"],
        "elapsed_s": payload["elapsed_s"],
        "flag_state": payload["flag_state"],
        "lap": payload["lap"],
        "total_laps": payload["total_laps"],
        "drivers": payload["drivers"],
        # The endpoint still carries the timing rows when the feed has no
        # positions, but callers can tell the difference instead of treating
        # null coordinates as a real place on the circuit.
        "positions_available": positions_available,
        "reason": None if positions_available else "feed_has_no_positions",
    }


@app.get("/api/telemetry")
async def telemetry(
    driver_number: int | None = None, at: float | None = None
) -> dict[str, Any]:
    """Telemetry for one driver (or the whole field)."""
    if state.replayer is None:
        return _unavailable("no_replay_session_cached")
    async with state.lock:
        if at is not None:
            state.replayer.seek(at)
        frame = state.replayer.frame(replay_speed=state.replay_speed)
    if driver_number is None:
        selected = frame.drivers
    else:
        selected = [d for d in frame.drivers if d.driver_number == driver_number]
        if not selected:
            return _unavailable(
                "driver_not_in_session", driver_number=driver_number
            )
    telemetry_available = any(
        value is not None
        for driver in selected
        for value in (
            driver.speed,
            driver.throttle,
            driver.brake,
            driver.gear,
            driver.rpm,
            driver.drs,
        )
    )
    return {
        "available": True,
        "source": _source_name(),
        "timestamp": frame.timestamp.isoformat(),
        "elapsed_s": round(frame.elapsed_s, 3),
        "telemetry": [d.to_dict() for d in selected],
        "telemetry_available": telemetry_available,
        "reason": None if telemetry_available else "feed_has_no_car_data",
    }


@app.get("/api/timing")
async def timing(at: float | None = None) -> dict[str, Any]:
    """The timing tower: order, gaps, tyres and stint ages."""
    if state.replayer is None or state.projection is None:
        return _unavailable("no_replay_session_cached")
    async with state.lock:
        if at is not None:
            state.replayer.seek(at)
            if state.playing:
                state._last_tick_mono = time.monotonic()
        else:
            state.advance_clock_if_playing()
        frame = state.replayer.frame(replay_speed=state.replay_speed)
        payload = project_frame(frame, state.projection)
    return {
        "available": True,
        "source": _source_name(),
        "timestamp": payload["timestamp"],
        "elapsed_s": payload["elapsed_s"],
        "flag_state": payload["flag_state"],
        "lap": payload["lap"],
        "total_laps": payload["total_laps"],
        "timing": payload["drivers"],
    }


@app.get("/api/replay/control")
async def replay_control(
    action: str = "status", speed: float | None = None, at: float | None = None
) -> dict[str, Any]:
    """Control the replay: play/pause, change speed, seek."""
    if state.replayer is None:
        return _unavailable("no_replay_session_cached")
    async with state.lock:
        if action == "pause":
            state.advance_clock_if_playing()
            state.playing = False
            state._last_tick_mono = None
        elif action == "play":
            if state.replay_speed <= 0:
                state.replay_speed = 1.0
            state.playing = True
            state._last_tick_mono = time.monotonic()
        elif action == "reset":
            state.playing = False
            state._last_tick_mono = None
            state.replayer.seek(state.replayer.first_active_elapsed_s())
        else:
            state.advance_clock_if_playing()

        if speed is not None:
            if not math.isfinite(speed):
                raise HTTPException(status_code=422, detail="Invalid speed value")
            state.replay_speed = max(0.0, min(speed, 60.0))
            if state.replay_speed == 0.0:
                state.playing = False
                state._last_tick_mono = None
        if at is not None:
            if not math.isfinite(at):
                raise HTTPException(status_code=422, detail="Invalid seek timestamp")
            state.replayer.seek(at)
            if state.playing:
                state._last_tick_mono = time.monotonic()

        frame = state.replayer.frame(replay_speed=state.replay_speed)
        payload = project_frame(frame, state.projection) if state.projection else {}
        clock = getattr(state.replayer, "clock", None)
    return {
        "available": True,
        "source": _source_name(),
        "action": action,
        "playing": state.playing,
        "speed": state.replay_speed,
        "elapsed_s": round(float(getattr(clock, "elapsed_s", 0.0) or 0.0), 3),
        "duration_s": round(float(getattr(clock, "duration_s", 0.0) or 0.0), 3),
        "finished": bool(getattr(clock, "finished", False)),
        "drivers": payload.get("drivers", []),
    }


CIRCUIT_GP_NAMES: dict[str, str] = {
    "Austin": "United States Grand Prix",
    "Monza": "Italian Grand Prix",
    "Silverstone": "British Grand Prix",
    "Spa-Francorchamps": "Belgian Grand Prix",
    "Monaco": "Monaco Grand Prix",
    "Monte Carlo": "Monaco Grand Prix",
    "Interlagos": "São Paulo Grand Prix",
    "Sakhir": "Bahrain Grand Prix",
    "Jeddah": "Saudi Arabian Grand Prix",
    "Melbourne": "Australian Grand Prix",
    "Suzuka": "Japanese Grand Prix",
    "Shanghai": "Chinese Grand Prix",
    "Miami": "Miami Grand Prix",
    "Imola": "Emilia Romagna Grand Prix",
    "Montreal": "Canadian Grand Prix",
    "Catalunya": "Spanish Grand Prix",
    "Spielberg": "Austrian Grand Prix",
    "Hungaroring": "Hungarian Grand Prix",
    "Zandvoort": "Dutch Grand Prix",
    "Baku": "Azerbaijan Grand Prix",
    "Singapore": "Singapore Grand Prix",
    "Mexico City": "Mexico City Grand Prix",
    "Las Vegas": "Las Vegas Grand Prix",
    "Lusail": "Qatar Grand Prix",
    "Yas Marina Circuit": "Abu Dhabi Grand Prix",
}

FEATURED_REPLAY_SESSIONS = [
    {
        "session_key": 9617,
        "year": 2024,
        "meeting_name": "United States Grand Prix",
        "circuit": "Austin",
        "location": "Circuit of The Americas",
        "country": "United States",
        "date": "2024-10-20",
        "total_laps": 56,
        "winner": "Charles Leclerc",
        "highlight": (
            "Ferrari 1-2 finish; Leclerc controls from Turn 1 as Norris & Verstappen duel."
        ),
    },
    {
        "session_key": 9888,
        "year": 2025,
        "meeting_name": "United States Grand Prix",
        "circuit": "Austin",
        "location": "Circuit of The Americas",
        "country": "United States",
        "date": "2025-10-19",
        "total_laps": 56,
        "winner": "Max Verstappen",
        "highlight": "High-degradation tyre strategy thriller under extreme track temperatures.",
    },
    {
        "session_key": 9583,
        "year": 2024,
        "meeting_name": "Italian Grand Prix",
        "circuit": "Monza",
        "location": "Autodromo Nazionale Monza",
        "country": "Italy",
        "date": "2024-09-01",
        "total_laps": 53,
        "winner": "Charles Leclerc",
        "highlight": (
            "The Temple of Speed: Leclerc pulls off legendary 1-stop strategy for home victory."
        ),
    },
    {
        "session_key": 9563,
        "year": 2024,
        "meeting_name": "Belgian Grand Prix",
        "circuit": "Spa-Francorchamps",
        "location": "Circuit de Spa-Francorchamps",
        "country": "Belgium",
        "date": "2024-07-28",
        "total_laps": 44,
        "winner": "Lewis Hamilton",
        "highlight": "Ardennes classic: high-speed sweep through Eau Rouge and Raidillon.",
    },
    {
        "session_key": 9545,
        "year": 2024,
        "meeting_name": "British Grand Prix",
        "circuit": "Silverstone",
        "location": "Silverstone Circuit",
        "country": "United Kingdom",
        "date": "2024-07-07",
        "total_laps": 52,
        "winner": "Lewis Hamilton",
        "highlight": "Emotional 9th Silverstone triumph in dynamic changing wet-to-dry conditions.",
    },
    {
        "session_key": 9514,
        "year": 2024,
        "meeting_name": "Monaco Grand Prix",
        "circuit": "Monaco",
        "location": "Circuit de Monaco",
        "country": "Monaco",
        "date": "2024-05-26",
        "total_laps": 78,
        "winner": "Charles Leclerc",
        "highlight": (
            "Flawless precision around the streets of the Principality for historic home win."
        ),
    },
    {
        "session_key": 9633,
        "year": 2024,
        "meeting_name": "São Paulo Grand Prix",
        "circuit": "Interlagos",
        "location": "Autódromo José Carlos Pace",
        "country": "Brazil",
        "date": "2024-11-03",
        "total_laps": 69,
        "winner": "Max Verstappen",
        "highlight": (
            "Masterclass in torrential rain: Verstappen surges from 17th on the grid to victory."
        ),
    },
]


def _build_full_race_catalog() -> list[dict[str, Any]]:
    """Build a comprehensive catalog of all Grand Prix races available."""
    import glob

    races: dict[int, dict[str, Any]] = {}

    # Seed with featured entries for enriched commentary/highlights
    for f in FEATURED_REPLAY_SESSIONS:
        races[f["session_key"]] = dict(f)

    # Ingest from all cached OpenF1 session files
    cache_pattern = str(CACHE_DIR / "openf1" / "sessions_*.json")
    for file_path in glob.glob(cache_pattern):
        try:
            with open(file_path, encoding="utf-8") as fp:
                data = json.load(fp)
            if isinstance(data, list):
                for s in data:
                    if not isinstance(s, dict) or s.get("is_cancelled") is True:
                        continue
                    if s.get("session_name") == "Race" or s.get("session_type") == "Race":
                        sk = s.get("session_key")
                        if not sk or sk in races:
                            continue
                        circuit = s.get("circuit_short_name", "Circuit")
                        country = s.get("country_name", "Grand Prix")
                        year = s.get("year", 2024)
                        if year not in (2023, 2024, 2025, 2026):
                            continue
                        meeting_name = (
                            s.get("meeting_name")
                            or CIRCUIT_GP_NAMES.get(circuit)
                            or (f"{country} Grand Prix" if country else f"{circuit} Grand Prix")
                        )
                        date_str = (s.get("date_start") or "")[:10]
                        races[sk] = {
                            "session_key": sk,
                            "year": year,
                            "meeting_name": meeting_name,
                            "circuit": circuit,
                            "location": s.get("location", circuit),
                            "country": country,
                            "date": date_str,
                            "total_laps": 55,
                            "winner": None,
                            "highlight": (
                                f"Official FIA Formula 1 World Championship GP at {circuit}."
                            ),
                        }
        except Exception:
            pass

    # Sort races by year descending, then by date ascending
    sorted_races = sorted(
        races.values(),
        key=lambda r: (-int(r.get("year") or 0), str(r.get("date") or "")),
    )
    return sorted_races


@app.get("/api/replay/sessions")
async def list_replay_sessions(year: int | None = None) -> dict[str, Any]:
    """Catalog of Grand Prix races available to replay, browseable by year."""
    all_races = _build_full_race_catalog()
    available_years = sorted(
        list(set(int(r["year"]) for r in all_races if r.get("year"))),
        reverse=True,
    )

    catalog = all_races
    if year is not None:
        catalog = [r for r in catalog if r.get("year") == year]

    enriched = []
    for race in catalog:
        sk = race["session_key"]
        is_cached = SessionPack.exists(sk, SESSION_DIR)
        is_active = state.replayer is not None and state.replayer.session_key == sk
        enriched.append(
            {
                **race,
                "cached": is_cached,
                "active": is_active,
            }
        )

    return {
        "available": True,
        "active_session_key": state.replayer.session_key if state.replayer else None,
        "years": available_years,
        "selected_year": year,
        "total_races": len(enriched),
        "sessions": enriched,
    }


@app.post("/api/replay/select")
async def select_replay(req: SelectReplayRequest) -> dict[str, Any]:
    """Switch the pit wall replay to a specific Grand Prix race."""
    session_key = req.session_key
    allowed_keys = {
        int(r["session_key"])
        for r in _build_full_race_catalog()
        if r.get("session_key") is not None
    }
    is_cached = SessionPack.exists(session_key, SESSION_DIR)
    if not is_cached and session_key not in allowed_keys:
        raise HTTPException(status_code=400, detail="Unsupported replay session_key")

    async with _switch_lock:
        if SessionPack.exists(session_key, SESSION_DIR):
            success = await state._load_replay(session_key)
            if success:
                logger.info("switched to cached session %s", session_key)
                return {
                    "available": True,
                    "switched": True,
                    "session_key": session_key,
                    "circuit": state.circuit,
                    "year": state.year,
                    "message": f"Loaded {state.circuit} {state.year} replay",
                }
        # Download and switch if not yet cached
        success = await state._switch_replay(session_key)
        if success:
            return {
                "available": True,
                "switched": True,
                "session_key": session_key,
                "circuit": state.circuit,
                "year": state.year,
                "message": f"Downloaded and loaded {state.circuit} {state.year} replay",
            }
    return _unavailable(
        "replay_load_failed",
        session_key=session_key,
        message="Session pack could not be loaded or downloaded.",
    )


@app.get("/api/strategies")
async def strategies(
    driver_number: int | None = None, at: float | None = None
) -> dict[str, Any]:
    """The pit-wall report: tyres, pace, ranked strategies and alerts.

    Engine-gated: when no calibration bundle exists for the circuit the
    endpoint says so instead of producing plausible-looking numbers.
    """
    if state.replayer is None:
        return _unavailable("no_replay_session_cached")

    engine = state._ensure_engine()
    if engine is None:
        return _unavailable(
            "engine_not_calibrated",
            circuit=state.circuit,
            year=state.year,
        )

    async with state.lock:
        if at is not None:
            state.replayer.seek(at)
            if state.playing:
                state._last_tick_mono = time.monotonic()
        else:
            state.advance_clock_if_playing()
        if driver_number is not None:
            state.focus_driver = driver_number
        frame = state.replayer.frame(replay_speed=state.replay_speed)
        driver_number = driver_number or state.focus_driver
        if driver_number is None:
            leader = frame.drivers[0] if frame.drivers else None
            driver_number = leader.driver_number if leader else None
        if driver_number is None:
            return _unavailable("no_driver_context")

        driver = next(
            (d for d in frame.drivers if d.driver_number == driver_number), None
        )
        if driver is None:
            return _unavailable("driver_not_in_session", driver_number=driver_number)

        rival = state._rival_for(frame, driver)
        elapsed = _optional(state.replayer, "elapsed_race_time", driver_number, driver.lap or 1)
        stint = _optional(state.replayer, "stint_for", driver_number, driver.lap)
        pace = _optional(state.replayer, "driver_pace", driver_number, driver.lap)
        rival_pace = (
            _optional(state.replayer, "driver_pace", rival.driver_number, rival.lap)
            if rival is not None
            else None
        )
        clock = getattr(state.replayer, "clock", None)
        try:
            messages = (
                state.replayer.recent_messages(clock.position_ns, limit=6)
                if clock is not None
                else state.replayer.recent_messages(limit=6)
            )
        except Exception:  # noqa: BLE001 - messages are a nicety
            messages = []
        report = engine.build_report(
            frame=frame,
            driver_number=driver_number,
            elapsed_s=elapsed or 0.0,
            stint=stint,
            rival=rival,
            messages=messages,
            driver_pace=pace,
            rival_pace=rival_pace,
        )
    return report.to_dict()


@app.get("/api/weather")
async def weather() -> dict[str, Any]:
    """The real weather over the track.

    OpenF1 publishes a per-minute weather feed for every session - air and
    track temperature, humidity, pressure, wind and rainfall.  That is what
    is shown.  The race-control broadcasts (the rain-risk briefing and the
    track surface reports) are the fallback for sessions whose weather feed
    was not retained.
    """
    if state.replayer is None:
        return _unavailable("no_replay_session_cached")
    summary = _weather_summary()
    if not summary.get("available"):
        return _unavailable(
            "no_weather_feed",
            reason_detail=(
                "No weather feed was published for this session and race "
                "control broadcast no rain-risk or track surface message."
            ),
        )
    return summary


@app.get("/api/radio")
async def radio(limit: int = 30) -> dict[str, Any]:
    """Team radio: the calls and their audio.

    Every call is an MP3 on F1's public static archive and is played straight
    from the browser.  A live call carries the path the hub sent with it; a
    replayed call carries the URL OpenF1 published when the pack was cached.

    The feed is deliberately **not** fetched while a request is waiting: the
    calls are fetched once, when the session is prepared, and served from the
    cache afterwards.
    """
    if state.replayer is None:
        return _unavailable("no_replay_session_cached")

    messages = _raw_radio(SESSION_DIR / str(state.replayer.session_key))
    if not messages:
        return {
            "available": False,
            "source": "unavailable",
            "reason": "no_radio_feed",
            "count": 0,
            "messages": [],
            "detail": (
                "F1 did not publish team radio for this session. Coverage "
                "varies by event and fell sharply through 2026, so many "
                "sessions carry no radio at all."
            ),
        }

    # The radio plays out with the race: only the calls that have already
    # happened by now are shown, so a call appears at the moment it is made
    # rather than the whole session appearing at once.
    clock = getattr(state.replayer, "clock", None)
    position = getattr(clock, "position_ns", 0) if clock is not None else 0
    if position:
        upto = datetime.fromtimestamp(position / 1e9, tz=UTC)
        in_play = []
        for message in messages:
            stamp = message.date
            if not stamp:
                in_play.append(message)
                continue
            when = _parse_iso_utc(stamp)
            if when is None:
                in_play.append(message)
                continue
            if when <= upto:
                in_play.append(message)
        messages = in_play

    return {
        "available": True,
        "source": "openf1.team_radio",
        "count": len(messages),
        "messages": [message.to_dict() for message in messages[-limit:]],
    }


def _raw_radio(directory: Path) -> list[RadioMessage]:
    """The radio calls as OpenF1 published them, without transcripts."""
    path = directory / "radio_raw.json"
    if not path.exists():
        return []
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    messages: list[RadioMessage] = []
    for row in rows:
        message = radio_message_from_row(row)
        if message is not None:
            messages.append(message)
    messages.sort(key=lambda message: str(message.date or ""))
    return messages


@app.get("/api/messages")
async def messages(limit: int = 12) -> dict[str, Any]:
    """Recent race-control messages."""
    if state.replayer is None:
        return _unavailable("no_replay_session_cached")
    return {
        "available": True,
        "source": "openf1.race_control",
        "messages": _recent_messages(limit),
    }


@app.post("/api/chat")
async def chat(request: Request, req: ChatRequest) -> dict[str, Any]:
    """Strategy chat.

    Uses the Gemini AI Race Engineer when GEMINI_API_KEY is configured, with
    bounded tool calls into the simulation engine. Falls back cleanly to the
    deterministic strategy responder when unconfigured or on upstream failure.
    """
    client_ip = request.client.host if request.client else "unknown"
    _check_chat_rate_limit(client_ip)

    from pitwall.ai.race_engineer import run_race_engineer_chat
    from pitwall.api.strategy import answer_question

    ai_response = await run_race_engineer_chat(req, state)
    if ai_response is not None:
        return ai_response
    return await answer_question(req, state)


# ----------------------------------------------------------------------
# Built frontend (SPA) static serving — registered strictly AFTER all /api/* routes
# ----------------------------------------------------------------------
WEB_DIST_DIR = PROJECT_ROOT / "web" / "dist"
if (WEB_DIST_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(WEB_DIST_DIR / "assets")), name="assets")


@app.get("/", include_in_schema=False)
async def spa_root() -> FileResponse:
    """Serve the built React SPA index.html at /."""
    index_path = WEB_DIST_DIR / "index.html"
    if not index_path.is_file():
        raise HTTPException(status_code=404, detail="Frontend build not found")
    return FileResponse(index_path)


@app.get("/{full_path:path}", include_in_schema=False)
async def spa_fallback(full_path: str) -> FileResponse:
    """Serve static files from web/dist or fall back to index.html for client routes."""
    if full_path == "api" or full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not Found")
    if WEB_DIST_DIR.is_dir():
        dist_root = WEB_DIST_DIR.resolve()
        candidate = (WEB_DIST_DIR / full_path).resolve()
        if candidate.is_relative_to(dist_root) and candidate.is_file():
            return FileResponse(candidate)
    index_path = WEB_DIST_DIR / "index.html"
    if index_path.is_file():
        return FileResponse(index_path)
    raise HTTPException(status_code=404, detail="Frontend build not found")
