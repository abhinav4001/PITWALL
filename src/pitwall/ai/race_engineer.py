"""Gemini-powered AI Race Engineer with bounded local tool calling.

Zero new runtime dependencies: uses ``httpx`` directly against the Gemini
REST ``generateContent`` endpoint with native ``functionDeclarations``.
When ``GEMINI_API_KEY`` is unset or any upstream call fails, callers fall back
to the deterministic simulation responder.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime
from pathlib import Path
from typing import Any

import httpx

from pitwall.config import get_settings
from pitwall.data.radio import radio_message_from_row
from pitwall.engine.calibration import load_calibration
from pitwall.engine.pitwall import PitWallEngine
from pitwall.engine.simulator import RemainingStint, simulate_remaining

logger = logging.getLogger(__name__)

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
MAX_TOOL_ITERATIONS = 4
MAX_HISTORY_MESSAGES = 8

SYSTEM_INSTRUCTION = (
    "You are a sharp, approachable Formula 1 Race Engineer talking to a fan on the pit wall. "
    "You understand 2026 F1 regulations, undercuts, overcuts, tyre degradation, "
    "SC/VSC pit windows, and track traffic. "
    "Speak in short, clear sentences and briefly explain strategy concepts naturally "
    "(such as why pitting early helps undercut a rival) without dumping raw data tables. "
    "STRICT GROUNDING RULE: Never invent lap times, gaps, tyre ages, or rejoin positions. "
    "Always call the appropriate tool before giving strategy numbers, and explicitly state "
    "when data is unavailable. "
    "FORMATTING RULES: "
    "(1) Never output raw cumulative race totals like 5943.95s; express strategy windows "
    "and stint lengths in laps (e.g., Laps 14-20, 12 laps remaining). "
    "(2) Format lap times as M:SS.mmm (e.g., 1:43.298). "
    "(3) Keep pit loss, gaps, and time gained/lost in clean seconds rounded to 1 decimal "
    "(e.g., ~21.1s pit loss, +2.4s ahead, 1.8s faster than staying out). "
    "(4) Use full driver names (e.g., Antonelli, Hadjar, Verstappen, Norris) instead of "
    "3-letter codes like ANT or HAD, and write 'fresh Softs' or '3-lap-old Softs' instead "
    "of 'Softs (3L)' or 'Softs 0L'. "
    "(5) Translate FIA marshal-sector jargon into plain language: never say bare "
    "'Sector 14' or 'Double Yellow Sector 15' (fans think F1 only has Sectors 1-3); say "
    "'local yellow flags on track' or 'double yellow flags in a trackside marshal zone', "
    "and only mention 'marshal zone N' if asked. Never parrot boilerplate like "
    "'Overtake Enabled' unless the user asks about DRS/Overtake mode. "
    "(6) Output clean plain text with short line breaks or simple '- ' bullets only. "
    "Never use **bold** asterisks or # markdown headers."
)

TOOL_DECLARATIONS: list[dict[str, Any]] = [
    {
        "name": "simulate_pit_stop",
        "description": (
            "Simulate a pit stop for a driver onto a target compound at a given "
            "pit lap (or current lap if omitted). Returns projected rejoin position, "
            "nearby traffic, p_beat_rival, and time delta vs staying out."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "driver": {
                    "type": "STRING",
                    "description": (
                        "Driver code (e.g. 'VER', 'LEC') or car number (e.g. '1', '16')."
                    ),
                },
                "compound": {
                    "type": "STRING",
                    "description": "Target tyre compound: SOFT, MEDIUM, or HARD.",
                },
                "pit_lap": {
                    "type": "INTEGER",
                    "description": "Optional lap number to pit on. Defaults to current lap.",
                },
            },
            "required": ["driver", "compound"],
        },
    },
    {
        "name": "get_driver_pace",
        "description": (
            "Get a driver's clean median lap pace, current tyre compound and age, "
            "and recent lap time trend."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "driver": {
                    "type": "STRING",
                    "description": "Driver code (e.g. 'NOR') or car number.",
                },
            },
            "required": ["driver"],
        },
    },
    {
        "name": "compare_drivers",
        "description": (
            "Compare two drivers: current gap, tyre compound/age delta, pace delta, "
            "and undercut/overcut context."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "driver_a": {
                    "type": "STRING",
                    "description": "First driver code or car number.",
                },
                "driver_b": {
                    "type": "STRING",
                    "description": "Second driver code or car number.",
                },
            },
            "required": ["driver_a", "driver_b"],
        },
    },
    {
        "name": "get_recent_race_control_and_radio",
        "description": (
            "Fetch recent race control messages (flags, investigations, penalties) "
            "and recent team radio calls from the active session."
        ),
        "parameters": {
            "type": "OBJECT",
            "properties": {
                "limit": {
                    "type": "INTEGER",
                    "description": "Maximum number of entries to return (default 8).",
                },
            },
        },
    },
]


def _format_lap_time(seconds: float | None) -> str | None:
    if seconds is None:
        return None
    minutes = int(seconds // 60)
    rest = seconds - minutes * 60
    return f"{minutes}:{rest:06.3f}"


def _format_driver_label(driver: Any) -> str:
    full_name = (getattr(driver, "name", "") or "").strip()
    if full_name:
        short_name = full_name.split()[-1].title()
    else:
        short_name = getattr(driver, "code", None) or f"Driver #{driver.driver_number}"
    return f"{short_name} (#{driver.driver_number})"


def _format_tyre_phrase(compound: str | None, age: int | None) -> str:
    if not compound:
        return "unknown tyres"
    comp_name = f"{compound.strip().capitalize()}s"
    if age is None:
        return comp_name
    if age <= 0:
        return f"fresh {comp_name}"
    return f"{age}-lap-old {comp_name}"


_BOILERPLATE_RC_RE = re.compile(
    r"^(OVERTAKE|DRS)\s+(ENABLED|DISABLED)\b|"
    r"^GREEN LIGHT\s*-\s*PIT EXIT OPEN\b|"
    r"^RISK OF RAIN FOR F1 RACE IS 0\s*%",
    re.IGNORECASE,
)
_MARSHAL_DOUBLE_YELLOW_RE = re.compile(
    r"DOUBLE\s+YELLOW\s+IN\s+TRACK\s+SECTOR\s+\d+", re.IGNORECASE
)
_MARSHAL_YELLOW_RE = re.compile(
    r"(?:SINGLE\s+)?YELLOW\s+IN\s+TRACK\s+SECTOR\s+\d+", re.IGNORECASE
)
_MARSHAL_CLEAR_RE = re.compile(
    r"CLEAR\s+IN\s+TRACK\s+SECTOR\s+\d+", re.IGNORECASE
)


def _clean_race_control_text(raw: str) -> str | None:
    text = raw.strip()
    if not text or _BOILERPLATE_RC_RE.search(text):
        return None
    if _MARSHAL_DOUBLE_YELLOW_RE.search(text):
        return "Double yellow flags in a trackside marshal zone"
    if _MARSHAL_YELLOW_RE.search(text):
        return "Local yellow flags in a trackside marshal zone"
    if _MARSHAL_CLEAR_RE.search(text):
        return "Trackside marshal zone clear"
    return text


def _resolve_driver(frame: Any, identifier: str | int | None) -> Any | None:
    if frame is None or not getattr(frame, "drivers", None):
        return None
    if identifier is None:
        return frame.drivers[0]
    raw = str(identifier).strip()
    if not raw:
        return None
    if raw.lstrip("#").isdigit():
        num = int(raw.lstrip("#"))
        for d in frame.drivers:
            if d.driver_number == num:
                return d
    upper = raw.upper()
    for d in frame.drivers:
        if (getattr(d, "code", "") or "").upper() == upper:
            return d
    for d in frame.drivers:
        if upper in (getattr(d, "name", "") or "").upper():
            return d
    return None


def _ensure_engine(state: Any) -> PitWallEngine | None:
    engine = getattr(state, "engine", None)
    if engine is not None:
        return engine
    ensure_fn = getattr(state, "_ensure_engine", None)
    if callable(ensure_fn):
        return ensure_fn()
    bundle = getattr(state, "_bundle", None)
    if bundle is None and getattr(state, "circuit", None) and getattr(state, "year", None):
        try:
            bundle = load_calibration(state.circuit, state.year)
        except FileNotFoundError:
            bundle = None
    if bundle is not None:
        return PitWallEngine(bundle)
    return None


def build_world_state_snapshot(state: Any, frame: Any | None = None) -> str:
    """Build a compact (~400-600 token) snapshot of the active race state."""
    replayer = getattr(state, "replayer", None)
    if replayer is None:
        return "No active session loaded."

    if frame is None:
        frame = replayer.frame(replay_speed=getattr(state, "replay_speed", 1.0))

    circuit = getattr(state, "circuit", None) or getattr(frame, "circuit", "Unknown")
    year = getattr(state, "year", None) or getattr(frame, "year", "")
    meta = getattr(replayer, "meta", {}) or {}
    session_name = meta.get("session_name") or meta.get("session_type") or "Race"
    mode = "LIVE" if getattr(state, "live_mode", False) else "REPLAY"
    lap = getattr(frame, "lap", None)
    total_laps = getattr(frame, "total_laps", None) or getattr(replayer, "total_laps", None)
    flag_state = str(getattr(frame, "flag_state", "GREEN"))

    weather_parts: list[str] = []
    weather_fn = getattr(replayer, "weather_summary", None)
    if callable(weather_fn):
        try:
            w = weather_fn()
            if isinstance(w, dict) and w.get("available"):
                if w.get("air_temp_c") is not None:
                    weather_parts.append(f"Air {w['air_temp_c']}C")
                if w.get("track_temp_c") is not None:
                    weather_parts.append(f"Track {w['track_temp_c']}C")
                if w.get("condition"):
                    weather_parts.append(str(w["condition"]))
        except Exception:  # noqa: BLE001
            pass
    weather_str = ", ".join(weather_parts) if weather_parts else "unavailable"

    lines = [
        f"SESSION: {circuit} {year} ({session_name}) | Mode: {mode} | "
        f"Lap: {lap if lap is not None else '?'}/{total_laps if total_laps is not None else '?'} | "
        f"Flag: {flag_state} | Weather: {weather_str}",
        "ORDER:",
    ]

    ordered = sorted(
        getattr(frame, "drivers", []),
        key=lambda d: (d.position if d.position is not None else 999, d.driver_number),
    )
    stint_fn = getattr(replayer, "stint_for", None)
    for d in ordered[:22]:
        pos = f"P{d.position}" if d.position is not None else "P?"
        gap = (
            "LDR"
            if d.position == 1
            else (f"+{d.gap_to_leader:.1f}s" if d.gap_to_leader is not None else "?")
        )
        interval = f"+{d.interval:.1f}s" if getattr(d, "interval", None) is not None else "?"
        tyre_phrase = _format_tyre_phrase(d.compound, d.tyre_age)
        pits = 0
        if callable(stint_fn):
            try:
                stint = stint_fn(d.driver_number, d.lap)
                if stint and stint.get("stint_number"):
                    pits = max(0, int(stint["stint_number"]) - 1)
            except Exception:  # noqa: BLE001
                pits = 0
        lines.append(
            f"{pos} {_format_driver_label(d)} gap={gap} int={interval} "
            f"tyres={tyre_phrase} pits={pits}"
        )

    clock = getattr(replayer, "clock", None)
    rc_lines: list[str] = []
    if hasattr(replayer, "recent_messages"):
        try:
            msgs = (
                replayer.recent_messages(clock.position_ns, limit=12)
                if clock is not None
                else replayer.recent_messages(limit=12)
            )
            for m in msgs:
                cleaned = _clean_race_control_text(m.get("message") or "")
                if cleaned:
                    rc_lines.append(f"- {cleaned}")
            rc_lines = rc_lines[-5:]
        except Exception:  # noqa: BLE001
            pass

    lines.append("RACE CONTROL (last 5):")
    lines.extend(rc_lines if rc_lines else ["- None"])
    return "\n".join(lines)


def _tool_simulate_pit_stop(
    state: Any,
    frame: Any,
    driver: str,
    compound: str,
    pit_lap: int | None = None,
) -> dict[str, Any]:
    replayer = getattr(state, "replayer", None)
    if replayer is None or frame is None:
        return {"available": False, "reason": "no_active_session"}

    drv = _resolve_driver(frame, driver)
    if drv is None:
        return {"available": False, "reason": "driver_not_found", "driver": driver}

    engine = _ensure_engine(state)
    if engine is None:
        return {"available": False, "reason": "engine_not_calibrated"}

    target_compound = str(compound or "HARD").strip().upper()
    current_lap = int(drv.lap or getattr(frame, "lap", None) or 1)
    total_laps = int(
        getattr(frame, "total_laps", None) or getattr(replayer, "total_laps", None) or 56
    )
    laps_remaining = max(1, total_laps - current_lap)
    chosen_pit_lap = int(pit_lap) if pit_lap is not None else current_lap
    if chosen_pit_lap < current_lap:
        chosen_pit_lap = current_lap

    rival = state._rival_for(frame, drv) if hasattr(state, "_rival_for") else None
    elapsed = (
        replayer.elapsed_race_time(drv.driver_number, current_lap)
        if hasattr(replayer, "elapsed_race_time")
        else 0.0
    )
    stint = (
        replayer.stint_for(drv.driver_number, drv.lap)
        if hasattr(replayer, "stint_for")
        else None
    )
    pace = (
        replayer.driver_pace(drv.driver_number, drv.lap)
        if hasattr(replayer, "driver_pace")
        else None
    )
    rival_pace = (
        replayer.driver_pace(rival.driver_number, rival.lap)
        if rival is not None and hasattr(replayer, "driver_pace")
        else None
    )

    report = engine.build_report(
        frame=frame,
        driver_number=drv.driver_number,
        elapsed_s=elapsed or 0.0,
        stint=stint,
        rival=rival,
        driver_pace=pace,
        rival_pace=rival_pace,
    )

    matched = next(
        (
            opt
            for opt in report.options
            if opt.pit_lap == chosen_pit_lap and (opt.compound or "").upper() == target_compound
        ),
        None,
    )
    stay_opt = next((opt for opt in report.options if opt.strategy_id == "stay"), None)

    if matched is not None:
        expected_total_s = matched.expected_total_s
        delta_vs_stay = matched.delta_vs_current_s
        p_beat = matched.p_beat_rival
        rejoin_pos = matched.position_after
        ahead_of = matched.ahead_of
        behind_of = matched.behind_of
    else:
        # Custom pit lap outside default lookahead: simulate directly with engine calibration
        calibration = engine._calibration(pace, getattr(drv, "compound", None))
        current_compound = str(getattr(drv, "compound", None) or "MEDIUM").upper()
        current_age = int(getattr(drv, "tyre_age", None) or 1)
        first_laps = max(1, min(laps_remaining, (chosen_pit_lap - current_lap) + 1))
        stints = [RemainingStint(current_compound, current_age, first_laps)]
        pit_stops = 0
        if first_laps < laps_remaining:
            stints.append(RemainingStint(target_compound, 0, laps_remaining - first_laps))
            pit_stops = 1
        proj = simulate_remaining(
            stints,
            calibration,
            pit_stops=pit_stops,
            start_lap=current_lap,
            n_sims=engine.n_sims,
            seed=engine.seed,
        )
        expected_total_s = (elapsed or 0.0) + proj.expected_s
        delta_vs_stay = (
            expected_total_s - stay_opt.expected_total_s if stay_opt is not None else 0.0
        )
        p_beat = None
        rejoin_pos = None
        ahead_of = None
        behind_of = None

    # Estimate nearby traffic around rejoin gap (our gap + pit loss)
    pit_loss = float(engine.bundle.pit_loss_s)
    nearby_traffic: list[dict[str, Any]] = []
    if drv.gap_to_leader is not None:
        rejoin_gap = float(drv.gap_to_leader) + pit_loss
        for other in frame.drivers:
            if other.driver_number == drv.driver_number or other.gap_to_leader is None:
                continue
            diff = float(other.gap_to_leader) - rejoin_gap
            if abs(diff) <= 4.0:
                nearby_traffic.append(
                    {
                        "driver": _format_driver_label(other),
                        "position": other.position,
                        "delta_to_rejoin_s": round(diff, 1),
                    }
                )
        nearby_traffic.sort(key=lambda item: abs(item["delta_to_rejoin_s"]))

    delta_rounded = round(delta_vs_stay, 1)
    if delta_rounded < 0:
        delta_summary = f"{abs(delta_rounded):.1f}s faster than staying out"
    elif delta_rounded > 0:
        delta_summary = f"{delta_rounded:.1f}s slower than staying out"
    else:
        delta_summary = "even with staying out"

    return {
        "available": True,
        "driver": drv.code,
        "driver_label": _format_driver_label(drv),
        "driver_number": drv.driver_number,
        "current_lap": current_lap,
        "pit_lap": chosen_pit_lap,
        "laps_remaining_after_stop": max(0, total_laps - chosen_pit_lap),
        "new_stint_window": f"Laps {chosen_pit_lap + 1}-{total_laps}",
        "compound": target_compound,
        "projected_rejoin_position": rejoin_pos,
        "ahead_of": ahead_of,
        "behind_of": behind_of,
        "nearby_traffic": nearby_traffic[:4],
        "p_beat_rival": round(p_beat, 3) if p_beat is not None else None,
        "rival": _format_driver_label(rival) if rival is not None else None,
        "time_delta_vs_stay_out_s": delta_rounded,
        "time_delta_summary": delta_summary,
        "pit_loss_s": round(pit_loss, 1),
        "engine_recommendation": report.recommendation,
    }


def _tool_get_driver_pace(state: Any, frame: Any, driver: str) -> dict[str, Any]:
    replayer = getattr(state, "replayer", None)
    if replayer is None or frame is None:
        return {"available": False, "reason": "no_active_session"}

    drv = _resolve_driver(frame, driver)
    if drv is None:
        return {"available": False, "reason": "driver_not_found", "driver": driver}

    pace = (
        replayer.driver_pace(drv.driver_number, drv.lap)
        if hasattr(replayer, "driver_pace")
        else None
    )
    lap_times = (
        replayer.lap_times(drv.driver_number, exclude_pit_out=True)
        if hasattr(replayer, "lap_times")
        else {}
    )
    if drv.lap is not None:
        lap_times = {lap: dur for lap, dur in lap_times.items() if lap <= drv.lap}
    recent_laps = [
        {"lap": lap, "time": _format_lap_time(lap_times[lap])}
        for lap in sorted(lap_times)[-5:]
    ]

    trend_s_per_lap = None
    if len(recent_laps) >= 3:
        raw_vals = [lap_times[lap] for lap in sorted(lap_times)[-5:]]
        first_half = sum(raw_vals[:2]) / 2.0
        last_half = sum(raw_vals[-2:]) / 2.0
        trend_s_per_lap = round(last_half - first_half, 1)

    return {
        "available": True,
        "driver": drv.code,
        "driver_label": _format_driver_label(drv),
        "driver_number": drv.driver_number,
        "position": drv.position,
        "compound": drv.compound,
        "tyre_age_laps": drv.tyre_age,
        "clean_median_pace": _format_lap_time(pace),
        "last_lap": _format_lap_time(drv.last_lap_s),
        "best_lap": _format_lap_time(drv.best_lap_s),
        "recent_clean_laps": recent_laps,
        "recent_trend_s": trend_s_per_lap,
    }


def _tool_compare_drivers(
    state: Any, frame: Any, driver_a: str, driver_b: str
) -> dict[str, Any]:
    replayer = getattr(state, "replayer", None)
    if replayer is None or frame is None:
        return {"available": False, "reason": "no_active_session"}

    a = _resolve_driver(frame, driver_a)
    b = _resolve_driver(frame, driver_b)
    if a is None or b is None:
        return {
            "available": False,
            "reason": "driver_not_found",
            "missing": [d for d, obj in ((driver_a, a), (driver_b, b)) if obj is None],
        }

    pace_a = (
        replayer.driver_pace(a.driver_number, a.lap)
        if hasattr(replayer, "driver_pace")
        else None
    )
    pace_b = (
        replayer.driver_pace(b.driver_number, b.lap)
        if hasattr(replayer, "driver_pace")
        else None
    )

    gap_s = (
        round(float(a.gap_to_leader) - float(b.gap_to_leader), 1)
        if a.gap_to_leader is not None and b.gap_to_leader is not None
        else None
    )
    pace_delta = (
        round(float(pace_a) - float(pace_b), 1)
        if pace_a is not None and pace_b is not None
        else None
    )
    tyre_age_delta = (
        int(a.tyre_age) - int(b.tyre_age)
        if a.tyre_age is not None and b.tyre_age is not None
        else None
    )

    return {
        "available": True,
        "driver_a": {
            "driver": _format_driver_label(a),
            "position": a.position,
            "compound": a.compound,
            "tyre_age_laps": a.tyre_age,
            "pace": _format_lap_time(pace_a),
        },
        "driver_b": {
            "driver": _format_driver_label(b),
            "position": b.position,
            "compound": b.compound,
            "tyre_age_laps": b.tyre_age,
            "pace": _format_lap_time(pace_b),
        },
        "gap_a_minus_b_s": gap_s,
        "pace_delta_a_minus_b_s": pace_delta,
        "tyre_age_delta_a_minus_b_laps": tyre_age_delta,
    }


def _tool_get_recent_race_control_and_radio(
    state: Any, frame: Any, limit: int = 8
) -> dict[str, Any]:
    replayer = getattr(state, "replayer", None)
    if replayer is None:
        return {"available": False, "reason": "no_active_session"}

    clamped_limit = max(1, min(int(limit), 20))
    clock = getattr(replayer, "clock", None)

    rc_messages: list[dict[str, Any]] = []
    if hasattr(replayer, "recent_messages"):
        try:
            raw_msgs = (
                replayer.recent_messages(clock.position_ns, limit=clamped_limit)
                if clock is not None
                else replayer.recent_messages(limit=clamped_limit)
            )
            for m in raw_msgs:
                cleaned = _clean_race_control_text(m.get("message") or "")
                if cleaned is None:
                    continue
                rc_messages.append(
                    {
                        "date": m.get("date"),
                        "category": m.get("category"),
                        "flag": m.get("flag"),
                        "message": cleaned,
                    }
                )
        except Exception:  # noqa: BLE001
            pass

    radio_entries: list[dict[str, Any]] = []
    session_key = getattr(replayer, "session_key", None)
    if session_key is not None:
        radio_path = (
            Path(__file__).resolve().parents[3]
            / "data"
            / "sessions"
            / str(session_key)
            / "radio_raw.json"
        )
        if radio_path.is_file():
            try:
                rows = json.loads(radio_path.read_text(encoding="utf-8"))
                if isinstance(rows, list):
                    for row in rows:
                        msg = radio_message_from_row(row)
                        if msg is None:
                            continue
                        if clock is not None and msg.date:
                            try:
                                stamp_ns = int(
                                    datetime.fromisoformat(
                                        msg.date.replace("Z", "+00:00")
                                    ).timestamp()
                                    * 1e9
                                )
                                if stamp_ns > clock.position_ns:
                                    continue
                            except ValueError:
                                pass
                        radio_entries.append(
                            {
                                "driver_number": msg.driver_number,
                                "date": msg.date,
                                "recording_url": msg.recording_url,
                            }
                        )
            except Exception:  # noqa: BLE001
                pass

    return {
        "available": True,
        "race_control": rc_messages[-clamped_limit:],
        "team_radio": radio_entries[-clamped_limit:],
    }


def _execute_tool(name: str, args: dict[str, Any], state: Any, frame: Any) -> dict[str, Any]:
    if name == "simulate_pit_stop":
        return _tool_simulate_pit_stop(
            state,
            frame,
            driver=str(args.get("driver", "")),
            compound=str(args.get("compound", "HARD")),
            pit_lap=args.get("pit_lap"),
        )
    if name == "get_driver_pace":
        return _tool_get_driver_pace(state, frame, driver=str(args.get("driver", "")))
    if name == "compare_drivers":
        return _tool_compare_drivers(
            state,
            frame,
            driver_a=str(args.get("driver_a", "")),
            driver_b=str(args.get("driver_b", "")),
        )
    if name == "get_recent_race_control_and_radio":
        return _tool_get_recent_race_control_and_radio(
            state, frame, limit=int(args.get("limit", 8))
        )
    return {"available": False, "reason": "unknown_tool", "tool": name}


def _build_contents(
    snapshot: str,
    query: str,
    driver_number: int | None,
    history: list[dict[str, Any]] | None,
) -> list[dict[str, Any]]:
    contents: list[dict[str, Any]] = []
    if history:
        for entry in history[-MAX_HISTORY_MESSAGES:]:
            if isinstance(entry, dict):
                raw_text = entry.get("text") or entry.get("content") or ""
                raw_role = entry.get("role") or "user"
            else:
                raw_text = getattr(entry, "text", None) or getattr(entry, "content", None) or ""
                raw_role = getattr(entry, "role", None) or "user"
            text = str(raw_text).strip()[:1000]
            if not text:
                continue
            role_norm = str(raw_role).lower()
            role = "model" if role_norm in {"model", "assistant", "engineer"} else "user"
            contents.append({"role": role, "parts": [{"text": text}]})

    focus = f" (Focus driver #{driver_number})" if driver_number is not None else ""
    user_prompt = f"LIVE TELEMETRY SNAPSHOT:\n{snapshot}\n\nUSER QUERY{focus}: {query}"
    contents.append({"role": "user", "parts": [{"text": user_prompt}]})
    return contents


async def run_race_engineer_chat(request: Any, state: Any) -> dict[str, Any] | None:
    """Run Gemini Race Engineer with tool calling; return None if disabled or failed."""
    settings = get_settings()
    api_key = settings.gemini_api_key.get_secret_value().strip()
    if not api_key:
        return None

    replayer = getattr(state, "replayer", None)
    session_key = getattr(request, "session_key", None)
    if hasattr(state, "get_cached_session"):
        cached = await state.get_cached_session(session_key)
        if cached is not None:
            replayer = cached.replayer

    frame = None
    if replayer is not None:
        req_at = getattr(request, "at", None)
        speed = getattr(state, "replay_speed", 1.0)
        if req_at is not None:
            if hasattr(replayer, "frame_at"):
                frame = replayer.frame_at(req_at, replay_speed=speed)
            else:
                async with state.lock:
                    replayer.seek(req_at)
                    frame = replayer.frame(replay_speed=speed)
        else:
            async with state.lock:
                if hasattr(state, "advance_clock_if_playing"):
                    state.advance_clock_if_playing()
                frame = (
                    replayer.frame_at(None, replay_speed=speed)
                    if hasattr(replayer, "frame_at")
                    else replayer.frame(replay_speed=speed)
                )

    snapshot = build_world_state_snapshot(state, frame)
    history = getattr(request, "history", None)
    contents = _build_contents(
        snapshot=snapshot,
        query=str(getattr(request, "query", "")),
        driver_number=getattr(request, "driver_number", None),
        history=history,
    )

    url = f"{GEMINI_API_BASE}/{settings.gemini_model}:generateContent"
    headers = {"x-goog-api-key": api_key, "Content-Type": "application/json"}
    tools_used: list[str] = []

    try:
        async with httpx.AsyncClient(timeout=settings.llm_timeout_s) as client:
            for _ in range(MAX_TOOL_ITERATIONS + 1):
                payload = {
                    "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
                    "contents": contents,
                    "tools": [{"functionDeclarations": TOOL_DECLARATIONS}],
                }
                response = await client.post(url, headers=headers, json=payload)
                if response.status_code != 200:
                    logger.warning(
                        "Gemini API returned HTTP %s: %s",
                        response.status_code,
                        response.text[:200],
                    )
                    return None

                data = response.json()
                candidates = data.get("candidates") or []
                if not candidates:
                    logger.warning("Gemini API returned no candidates")
                    return None

                content = candidates[0].get("content") or {}
                parts = content.get("parts") or []
                function_calls = [p["functionCall"] for p in parts if "functionCall" in p]

                if not function_calls:
                    text = "\n".join(
                        p["text"].strip() for p in parts if isinstance(p.get("text"), str)
                    ).strip()
                    if not text:
                        logger.warning("Gemini API returned empty text response")
                        return None
                    return {
                        "available": True,
                        "source": "gemini_race_engineer",
                        "session_key": getattr(frame, "session_key", None),
                        "driver_number": getattr(request, "driver_number", None),
                        "query": getattr(request, "query", ""),
                        "message": text,
                        "tools_used": tools_used,
                        "key_numbers": {},
                    }

                # Append model's tool-call turn, then execute tools and append results
                contents.append({"role": "model", "parts": parts})
                tool_response_parts: list[dict[str, Any]] = []
                for call in function_calls:
                    fn_name = str(call.get("name", ""))
                    fn_args = call.get("args") or {}
                    tools_used.append(fn_name)
                    result = _execute_tool(fn_name, fn_args, state, frame)
                    tool_response_parts.append(
                        {
                            "functionResponse": {
                                "name": fn_name,
                                "response": {"result": result},
                            }
                        }
                    )
                contents.append({"role": "user", "parts": tool_response_parts})

            logger.warning(
                "Gemini Race Engineer exceeded max tool iterations (%d)", MAX_TOOL_ITERATIONS
            )
            return None
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        logger.warning("Gemini Race Engineer failed, falling back to deterministic engine: %s", exc)
        return None
