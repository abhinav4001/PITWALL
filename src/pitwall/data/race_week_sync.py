"""Automated Race-Week Sync & Dynamic Track Layout Generator.

Detects the active/next upcoming Grand Prix from Jolpica-F1, caches normalized
1000x1000 SVG + 3D (x, y, z) track geometry to ``data/cache/tracks/<circuit_id>.json``
using a single-lap windowed OpenF1 ``/v1/location`` fetch, and falls back
cleanly to canonical circuit specs when OpenF1 history is unavailable.
"""

from __future__ import annotations

import json
import logging
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from pitwall.data.circuits import CIRCUIT_SPECS, get_circuit_specs, resolve_circuit_id
from pitwall.data.jolpica import JolpicaClient
from pitwall.data.openf1 import OpenF1Client
from pitwall.data.track import resolve_outline

logger = logging.getLogger(__name__)

_PROJECT_ROOT = Path(__file__).resolve().parents[3]
TRACK_CACHE_DIR = _PROJECT_ROOT / "data" / "cache" / "tracks"
OUTLINE_CACHE_DIR = _PROJECT_ROOT / "data" / "track_outlines"
VIEWBOX_SIZE = 1000.0
PADDING = 80.0

_OPENF1_SHORT_NAME_ALIASES: dict[str, str] = {
    "yas_marina": "Yas Marina Circuit",
    "monaco": "Monte Carlo",
    "bahrain": "Sakhir",
    "americas": "Austin",
    "rodriguez": "Mexico City",
    "marina_bay": "Singapore",
    "catalunya": "Catalunya",
    "hungaroring": "Hungaroring",
    "red_bull_ring": "Spielberg",
    "villeneuve": "Montreal",
    "albert_park": "Melbourne",
    "losail": "Lusail",
    "vegas": "Las Vegas",
}


def _svg_point_count(svg_path: str | None) -> int:
    if not svg_path:
        return 0
    return svg_path.count(" L ") + (1 if svg_path.strip().startswith("M ") else 0)


def _parse_jolpica_dt(date_str: str | None, time_str: str | None) -> datetime | None:
    if not date_str:
        return None
    raw = f"{date_str}T{time_str or '12:00:00Z'}"
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def _race_sessions(race: dict[str, Any]) -> list[dict[str, str]]:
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
    sessions.sort(key=lambda s: s["date_start"])
    return sessions


def normalize_track_points(
    raw_points: list[dict[str, Any]],
    *,
    max_points: int = 120,
) -> dict[str, Any] | None:
    """Normalize raw OpenF1 (x, y, z) points into 1000x1000 SVG path + 3D coords."""
    valid = [
        (float(p["x"]), float(p["y"]), float(p.get("z") or 0.0))
        for p in raw_points
        if p.get("x") is not None and p.get("y") is not None
    ]
    if len(valid) < 12:
        return None

    step = max(1, len(valid) // max_points)
    sampled = valid[::step]

    xs = [pt[0] for pt in sampled]
    ys = [pt[1] for pt in sampled]
    zs = [pt[2] for pt in sampled]

    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    min_z, max_z = min(zs), max(zs)

    w = max(1.0, max_x - min_x)
    h = max(1.0, max_y - min_y)
    z_span = max(1.0, max_z - min_z)

    inner = VIEWBOX_SIZE - 2.0 * PADDING
    scale = min(inner / w, inner / h)
    ox = (VIEWBOX_SIZE - w * scale) / 2.0
    oy = (VIEWBOX_SIZE - h * scale) / 2.0

    points_3d: list[dict[str, float]] = []
    coords_2d: list[tuple[float, float]] = []
    for x, y, z in sampled:
        px = round(ox + (x - min_x) * scale, 1)
        py = round(oy + (max_y - y) * scale, 1)
        pz = round(((z - min_z) / z_span) * 60.0, 2)
        coords_2d.append((px, py))
        points_3d.append({"x": px, "y": py, "z": pz})

    svg_path = "M " + " L ".join(f"{px} {py}" for px, py in coords_2d) + " Z"
    sf = {"x": coords_2d[0][0], "y": coords_2d[0][1]}
    return {
        "viewBox": "0 0 1000 1000",
        "svg_path": svg_path,
        "start_finish": sf,
        "points_3d": points_3d,
    }


async def _fetch_openf1_track_geometry(
    openf1: OpenF1Client,
    *,
    short_name: str,
    season_year: int,
) -> dict[str, Any] | None:
    """Fetch 1 clean lap's (x, y, z) from OpenF1 for a circuit and normalize it."""
    now = datetime.now(UTC)
    candidate_session: dict[str, Any] | None = None

    for yr in (season_year, season_year - 1, season_year - 2):
        sessions = await openf1.get_sessions(year=yr, circuit_short_name=short_name)
        completed = [
            s
            for s in sessions
            if s.get("date_end")
            and s.get("is_cancelled") is not True
            and datetime.fromisoformat(str(s["date_end"]).replace("Z", "+00:00")) < now
            and str(s.get("session_type") or "") in {"Race", "Qualifying"}
        ]
        if completed:
            completed.sort(
                key=lambda s: (
                    0 if s.get("session_type") == "Qualifying" else 1,
                    str(s.get("date_end") or ""),
                ),
                reverse=True,
            )
            candidate_session = completed[0]
            break

    if candidate_session is None:
        return None

    sk = int(candidate_session["session_key"])
    drivers = await openf1.get_drivers(sk)
    if not drivers:
        return None

    for drv in drivers[:4]:
        dn = drv.get("driver_number")
        if dn is None:
            continue
        laps = await openf1.get_laps(sk, driver_number=int(dn))
        clean_laps = [
            lap
            for lap in laps
            if lap.get("date_start")
            and isinstance(lap.get("lap_duration"), (int, float))
            and 45.0 <= float(lap["lap_duration"]) <= 180.0
            and not lap.get("is_pit_out_lap")
        ]
        if not clean_laps:
            continue

        # Pick fastest clean lap
        best_lap = min(clean_laps, key=lambda l_row: float(l_row["lap_duration"]))
        dt0 = datetime.fromisoformat(str(best_lap["date_start"]).replace("Z", "+00:00"))
        dt1 = dt0 + timedelta(seconds=float(best_lap["lap_duration"]) + 0.5)

        loc_rows = await openf1.get_location(
            sk,
            driver_number=int(dn),
            date_gt=dt0.isoformat(),
            date_lt=dt1.isoformat(),
        )
        normalized = normalize_track_points(loc_rows)
        if normalized is not None:
            normalized["source"] = f"openf1.session_{sk}"
            return normalized

    return None


class RaceWeekSyncService:
    """Syncs active/next GP metadata and caches normalized circuit geometry."""

    def __init__(self, cache_dir: str | Path = TRACK_CACHE_DIR) -> None:
        self.cache_dir = Path(cache_dir)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.snapshot_file = self.cache_dir / "_race_week_current.json"
        self._latest_payload: dict[str, Any] | None = None

    def _track_file(self, circuit_id: str) -> Path:
        safe = "".join(ch for ch in circuit_id.lower() if ch.isalnum() or ch in ("_", "-"))
        return self.cache_dir / f"{safe or 'circuit'}.json"

    def load_cached_snapshot(self) -> dict[str, Any] | None:
        if self._latest_payload is not None:
            return self._latest_payload
        if self.snapshot_file.exists():
            try:
                data = json.loads(self.snapshot_file.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    cid = resolve_circuit_id(data.get("circuit_id"))
                    cached_svg = (data.get("track") or {}).get("svg_path")
                    cached_pts = _svg_point_count(cached_svg)
                    spec_pts = (
                        _svg_point_count(CIRCUIT_SPECS[cid]["svg_path"])
                        if cid in CIRCUIT_SPECS
                        else 0
                    )
                    if cached_pts < 30 or (
                        spec_pts > cached_pts and data.get("source") == "canonical"
                    ):
                        return None
                    self._latest_payload = data
                    return data
            except (OSError, json.JSONDecodeError):
                logger.warning("race_week_sync: unreadable snapshot %s", self.snapshot_file)
        return None

    async def sync(
        self,
        jolpica: JolpicaClient | None,
        openf1: OpenF1Client | None,
    ) -> dict[str, Any]:
        """Run a non-blocking race-week sync; serve stale cache if offline."""
        if jolpica is None:
            cached = self.load_cached_snapshot()
            if cached is not None:
                return cached
            return {"available": False, "reason": "jolpica_unavailable", "source": "unavailable"}

        now = datetime.now(UTC)
        races = await jolpica.get_season_schedule("current")
        if not races:
            cached = self.load_cached_snapshot()
            if cached is not None:
                return cached
            return {"available": False, "reason": "calendar_unavailable", "source": "unavailable"}

        selected: dict[str, Any] | None = None
        selected_sessions: list[dict[str, str]] = []
        latest_completed: dict[str, Any] | None = None
        status = "off_season"

        for idx, race in enumerate(races):
            sessions = _race_sessions(race)
            if not sessions:
                continue
            first_dt = datetime.fromisoformat(sessions[0]["date_start"])
            race_dt = datetime.fromisoformat(sessions[-1]["date_start"])
            if race_dt + timedelta(hours=3) > now:
                selected = race
                selected_sessions = sessions
                status = "weekend_in_progress" if now >= first_dt else "upcoming"
                if idx > 0:
                    latest_completed = races[idx - 1]
                break

        if selected is None:
            next_year = await jolpica.get_season_schedule(now.year + 1)
            if next_year:
                selected = next_year[0]
                selected_sessions = _race_sessions(selected)
                latest_completed = races[-1]
                status = "upcoming"
            else:
                selected = races[-1]
                selected_sessions = _race_sessions(selected)
                latest_completed = races[-1]
                status = "off_season"

        circuit = selected.get("Circuit") or {}
        loc = circuit.get("Location") or {}
        raw_circuit_id = str(circuit.get("circuitId") or "losail")
        circuit_id = resolve_circuit_id(raw_circuit_id)
        specs = get_circuit_specs(circuit_id)
        spec_svg_pts = _svg_point_count(specs.get("svg_path"))

        track_file = self._track_file(circuit_id)
        track_geom: dict[str, Any] | None = None
        if track_file.exists():
            try:
                loaded = json.loads(track_file.read_text(encoding="utf-8"))
                if isinstance(loaded, dict) and loaded.get("svg_path"):
                    track_geom = loaded
            except (OSError, json.JSONDecodeError):
                track_geom = None

        if track_geom is None and openf1 is not None:
            short_alias = _OPENF1_SHORT_NAME_ALIASES.get(
                circuit_id, str(specs.get("short_name") or circuit_id)
            )
            try:
                track_geom = await _fetch_openf1_track_geometry(
                    openf1,
                    short_name=short_alias,
                    season_year=int(selected.get("season") or now.year),
                )
            except Exception as exc:  # noqa: BLE001
                logger.warning("race_week_sync: OpenF1 track fetch failed: %s", exc)
                track_geom = None

            if track_geom is not None:
                try:
                    track_file.write_text(json.dumps(track_geom, indent=2), encoding="utf-8")
                except OSError:
                    logger.warning("race_week_sync: could not write %s", track_file)

        if track_geom is None and (circuit_id not in CIRCUIT_SPECS or spec_svg_pts < 30):
            season_yr = int(selected.get("season") or now.year)
            short_alias = _OPENF1_SHORT_NAME_ALIASES.get(
                circuit_id, str(specs.get("short_name") or circuit_id)
            )
            outline = resolve_outline(OUTLINE_CACHE_DIR, short_alias, season_yr)
            if outline is not None and len(outline.points) >= 30:
                norm = normalize_track_points(
                    [{"x": px, "y": py, "z": 0.0} for px, py in outline.points]
                )
                if norm is not None:
                    norm["source"] = outline.source
                    track_geom = norm

        if track_geom is None:
            track_geom = {
                "viewBox": "0 0 1000 1000",
                "svg_path": specs["svg_path"],
                "start_finish": specs.get("start_finish"),
                "points_3d": [],
                "source": "canonical",
            }

        next_session = None
        for s in selected_sessions:
            if datetime.fromisoformat(s["date_start"]) > now:
                next_session = s
                break

        payload = {
            "available": True,
            "source": track_geom.get("source", "canonical"),
            "synced_at": now.isoformat(),
            "status": status,
            "season": selected.get("season"),
            "round": int(selected["round"]) if selected.get("round") else None,
            "race_name": selected.get("raceName"),
            "circuit_id": circuit_id,
            "circuit_name": specs.get("full_name") or circuit.get("circuitName"),
            "locality": loc.get("locality"),
            "country": loc.get("country") or specs.get("country"),
            "location_detail": specs.get("location_detail")
            or f"{loc.get('locality', '')}, {loc.get('country', '')}".strip(", "),
            "date_start": selected_sessions[-1]["date_start"] if selected_sessions else None,
            "next_session": next_session,
            "sessions": selected_sessions,
            "latest_completed_round": (
                int(latest_completed["round"])
                if latest_completed and latest_completed.get("round")
                else None
            ),
            "latest_completed_name": (
                latest_completed.get("raceName") if latest_completed else None
            ),
            "track": {
                "viewBox": track_geom.get("viewBox", "0 0 1000 1000"),
                "svg_path": track_geom["svg_path"],
                "start_finish": track_geom.get("start_finish"),
                "points_3d": track_geom.get("points_3d") or [],
            },
            "specs": specs,
        }

        self._latest_payload = payload
        try:
            self.snapshot_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        except OSError:
            logger.warning("race_week_sync: could not write snapshot %s", self.snapshot_file)
        return payload
