"""Completed GP Session Replay & Car Telemetry endpoints backed by OpenF1."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from pitwall.data.openf1 import OpenF1Client

router = APIRouter(prefix="/api/telemetry", tags=["telemetry"])

_client_provider: Any = None


def set_client_provider(provider: Any) -> None:
    global _client_provider
    _client_provider = provider


def _get_client() -> OpenF1Client | None:
    return _client_provider() if _client_provider is not None else None


def _parse_iso(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


@router.get("/weekends")
async def list_completed_weekends(year: int | None = None) -> dict[str, Any]:
    """List completed GP weekends and their completed sessions for a season."""
    client = _get_client()
    if client is None:
        return {"available": False, "reason": "openf1_unavailable", "source": "unavailable"}

    now = datetime.now(UTC)
    target_year = year or now.year
    sessions = await client.get_sessions(year=target_year, ttl=300.0)
    if not sessions and year is None:
        target_year = now.year - 1
        sessions = await client.get_sessions(year=target_year, ttl=300.0)

    completed = []
    for s in sessions:
        if s.get("is_cancelled") is True:
            continue
        end_dt = _parse_iso(s.get("date_end"))
        if end_dt is not None and end_dt < now:
            completed.append(s)

    meetings: dict[int, dict[str, Any]] = {}
    for s in completed:
        mkey = int(s.get("meeting_key") or 0)
        if not mkey:
            continue
        entry = meetings.setdefault(
            mkey,
            {
                "meeting_key": mkey,
                "meeting_name": s.get("meeting_name")
                or f"{s.get('country_name', s.get('circuit_short_name', 'GP'))} Grand Prix",
                "circuit_short_name": s.get("circuit_short_name") or "Circuit",
                "country_name": s.get("country_name") or "",
                "location": s.get("location") or "",
                "year": s.get("year") or target_year,
                "date_start": s.get("date_start") or "",
                "sessions": [],
            },
        )
        entry["sessions"].append(
            {
                "session_key": int(s["session_key"]),
                "session_name": s.get("session_name") or s.get("session_type") or "Session",
                "session_type": s.get("session_type") or "",
                "date_start": s.get("date_start") or "",
                "date_end": s.get("date_end") or "",
            }
        )
        if s.get("date_start") and (
            not entry["date_start"] or s["date_start"] < entry["date_start"]
        ):
            entry["date_start"] = s["date_start"]

    for m in meetings.values():
        m["sessions"].sort(key=lambda x: x["date_start"])

    weekends = sorted(meetings.values(), key=lambda m: m["date_start"], reverse=True)
    return {
        "available": True,
        "source": "openf1",
        "year": target_year,
        "years": [2026, 2025, 2024, 2023],
        "weekends": weekends,
    }


def _sector_status(val: float | None, pb: float | None, overall: float | None) -> str | None:
    if val is None or val <= 0:
        return None
    if overall is not None and val <= overall + 1e-4:
        return "purple"
    if pb is not None and val <= pb + 1e-4:
        return "green"
    return "yellow"


@router.get("/session/{session_key}/summary")
async def session_summary(session_key: int) -> dict[str, Any]:
    """Classification, lap/sector times, and weather for a completed session."""
    client = _get_client()
    if client is None:
        return {"available": False, "reason": "openf1_unavailable", "source": "unavailable"}

    sessions, drivers_raw, laps_raw, positions_raw, weather_raw = await asyncio.gather(
        client.get_sessions(session_key=session_key, ttl=3600.0),
        client.get_drivers(session_key),
        client.get_laps(session_key),
        client.get_position(session_key),
        client.get_weather(session_key=session_key),
    )

    if not sessions and not drivers_raw:
        return {"available": False, "reason": "session_not_found", "source": "unavailable"}

    meta = sessions[0] if sessions else {}
    is_race = (meta.get("session_type") or "").lower() == "race"
    intervals_raw: list[dict[str, Any]] = []
    if is_race:
        intervals_raw = await client.get_intervals(session_key)

    latest_pos: dict[int, int] = {}
    for row in positions_raw:
        dn = row.get("driver_number")
        pos = row.get("position")
        if dn is not None and pos is not None:
            latest_pos[int(dn)] = int(pos)

    latest_int: dict[int, dict[str, Any]] = {}
    for row in intervals_raw:
        dn = row.get("driver_number")
        if dn is not None:
            latest_int[int(dn)] = row

    laps_by_driver: dict[int, list[dict[str, Any]]] = {}
    overall_best_lap: float | None = None
    overall_s1: float | None = None
    overall_s2: float | None = None
    overall_s3: float | None = None

    for lap in laps_raw:
        dn = lap.get("driver_number")
        if dn is None:
            continue
        num = int(dn)
        laps_by_driver.setdefault(num, []).append(lap)

        lt = lap.get("lap_duration")
        s1 = lap.get("duration_sector_1")
        s2 = lap.get("duration_sector_2")
        s3 = lap.get("duration_sector_3")
        if isinstance(lt, (int, float)) and lt > 0:
            overall_best_lap = lt if overall_best_lap is None else min(overall_best_lap, float(lt))
        if isinstance(s1, (int, float)) and s1 > 0:
            overall_s1 = s1 if overall_s1 is None else min(overall_s1, float(s1))
        if isinstance(s2, (int, float)) and s2 > 0:
            overall_s2 = s2 if overall_s2 is None else min(overall_s2, float(s2))
        if isinstance(s3, (int, float)) and s3 > 0:
            overall_s3 = s3 if overall_s3 is None else min(overall_s3, float(s3))

    drivers_out: list[dict[str, Any]] = []
    seen_drivers: set[int] = set()
    for drv in drivers_raw:
        dn = drv.get("driver_number")
        if dn is None or int(dn) in seen_drivers:
            continue
        num = int(dn)
        seen_drivers.add(num)

        d_laps = sorted(laps_by_driver.get(num, []), key=lambda x: int(x.get("lap_number") or 0))
        pb_lap: float | None = None
        pb_s1: float | None = None
        pb_s2: float | None = None
        pb_s3: float | None = None

        for l_row in d_laps:
            lt = l_row.get("lap_duration")
            s1 = l_row.get("duration_sector_1")
            s2 = l_row.get("duration_sector_2")
            s3 = l_row.get("duration_sector_3")
            if isinstance(lt, (int, float)) and lt > 0:
                pb_lap = lt if pb_lap is None else min(pb_lap, float(lt))
            if isinstance(s1, (int, float)) and s1 > 0:
                pb_s1 = s1 if pb_s1 is None else min(pb_s1, float(s1))
            if isinstance(s2, (int, float)) and s2 > 0:
                pb_s2 = s2 if pb_s2 is None else min(pb_s2, float(s2))
            if isinstance(s3, (int, float)) and s3 > 0:
                pb_s3 = s3 if pb_s3 is None else min(pb_s3, float(s3))

        formatted_laps = []
        for idx, l_row in enumerate(d_laps):
            lt = l_row.get("lap_duration")
            s1 = l_row.get("duration_sector_1")
            s2 = l_row.get("duration_sector_2")
            s3 = l_row.get("duration_sector_3")
            date_start = l_row.get("date_start")
            date_end = None
            start_dt = _parse_iso(date_start)
            if start_dt is not None and isinstance(lt, (int, float)) and lt > 0:
                date_end = (start_dt + timedelta(seconds=float(lt) + 0.5)).isoformat()
            elif idx + 1 < len(d_laps) and d_laps[idx + 1].get("date_start"):
                date_end = d_laps[idx + 1]["date_start"]

            formatted_laps.append(
                {
                    "lap_number": int(l_row.get("lap_number") or (idx + 1)),
                    "date_start": date_start,
                    "date_end": date_end,
                    "lap_duration": float(lt) if isinstance(lt, (int, float)) else None,
                    "s1": float(s1) if isinstance(s1, (int, float)) else None,
                    "s2": float(s2) if isinstance(s2, (int, float)) else None,
                    "s3": float(s3) if isinstance(s3, (int, float)) else None,
                    "s1_status": _sector_status(s1, pb_s1, overall_s1),
                    "s2_status": _sector_status(s2, pb_s2, overall_s2),
                    "s3_status": _sector_status(s3, pb_s3, overall_s3),
                    "is_pit_out_lap": bool(l_row.get("is_pit_out_lap")),
                    "st_speed": l_row.get("st_speed"),
                }
            )

        best_lap_obj = min(
            (x for x in formatted_laps if x["lap_duration"] is not None),
            key=lambda x: x["lap_duration"],
            default=None,
        )
        last_lap_obj = formatted_laps[-1] if formatted_laps else None
        int_row = latest_int.get(num, {})

        drivers_out.append(
            {
                "driver_number": num,
                "code": drv.get("name_acronym") or str(num),
                "full_name": drv.get("full_name") or drv.get("broadcast_name") or str(num),
                "team_name": drv.get("team_name") or "Unknown",
                "team_colour": drv.get("team_colour") or "71717a",
                "position": latest_pos.get(num),
                "gap_to_leader": int_row.get("gap_to_leader"),
                "interval": int_row.get("interval"),
                "best_lap_s": pb_lap,
                "best_lap_obj": best_lap_obj,
                "last_lap_s": last_lap_obj["lap_duration"] if last_lap_obj else None,
                "laps_completed": len(formatted_laps),
                "laps": formatted_laps,
            }
        )

    drivers_out.sort(
        key=lambda d: (
            d["position"] if d["position"] is not None else 999,
            d["best_lap_s"] if d["best_lap_s"] is not None else 9999.0,
            d["driver_number"],
        )
    )

    # Fill missing positions sequentially if OpenF1 didn't emit /position rows
    for idx, d in enumerate(drivers_out):
        if d["position"] is None:
            d["position"] = idx + 1

    latest_weather = weather_raw[-1] if weather_raw else None
    return {
        "available": True,
        "source": "openf1",
        "session": meta,
        "overall_best": {
            "lap_s": overall_best_lap,
            "s1": overall_s1,
            "s2": overall_s2,
            "s3": overall_s3,
        },
        "weather": (
            {
                "air_temperature": latest_weather.get("air_temperature"),
                "track_temperature": latest_weather.get("track_temperature"),
                "humidity": latest_weather.get("humidity"),
                "wind_speed": latest_weather.get("wind_speed"),
                "rainfall": latest_weather.get("rainfall"),
            }
            if latest_weather
            else None
        ),
        "drivers": drivers_out,
    }


@router.get("/session/{session_key}/car-data")
async def windowed_car_data(
    session_key: int,
    driver_number: int = Query(..., gt=0),
    date_start: str = Query(..., min_length=10),
    date_end: str = Query(..., min_length=10),
) -> dict[str, Any]:
    """Fetch windowed OpenF1 car_data strictly bounded by lap start/end."""
    client = _get_client()
    if client is None:
        return {"available": False, "reason": "openf1_unavailable", "source": "unavailable"}

    start_dt = _parse_iso(date_start)
    end_dt = _parse_iso(date_end)
    if start_dt is None or end_dt is None or end_dt <= start_dt:
        raise HTTPException(status_code=400, detail="Invalid date_start/date_end lap window")

    # Guard against accidental huge windows (>5 minutes)
    if (end_dt - start_dt).total_seconds() > 300:
        end_dt = start_dt + timedelta(seconds=300)

    rows = await client.get_car_data(
        session_key,
        driver_number=driver_number,
        date_gt=start_dt.isoformat(),
        date_lt=end_dt.isoformat(),
    )

    if not rows:
        return {
            "available": False,
            "reason": "no_car_data_for_lap",
            "source": "openf1",
            "has_drs": False,
            "samples": [],
        }

    # Downsample if needed to keep chart rendering crisp
    step = max(1, len(rows) // 300)
    sampled = rows[::step]
    has_drs = any(r.get("drs") is not None for r in sampled)

    samples = []
    for r in sampled:
        dt = _parse_iso(r.get("date"))
        t_s = round((dt - start_dt).total_seconds(), 3) if dt is not None else 0.0
        samples.append(
            {
                "t": t_s,
                "speed": r.get("speed") or 0,
                "throttle": r.get("throttle") or 0,
                "brake": r.get("brake") or 0,
                "gear": r.get("n_gear") or 0,
                "rpm": r.get("rpm") or 0,
                "drs": r.get("drs"),
            }
        )

    return {
        "available": True,
        "source": "openf1",
        "session_key": session_key,
        "driver_number": driver_number,
        "has_drs": has_drs,
        "sample_count": len(samples),
        "samples": samples,
    }


def _estimate_deg_slope(points: list[tuple[int, float]]) -> float | None:
    """Estimate lap-time degradation (seconds per lap) via least-squares slope."""
    if len(points) < 3:
        return None
    durations = sorted(p[1] for p in points)
    median = durations[len(durations) // 2]
    clean = [(x, y) for x, y in points if y <= median * 1.07]
    if len(clean) < 3:
        return None
    n = float(len(clean))
    sum_x = sum(x for x, _ in clean)
    sum_y = sum(y for _, y in clean)
    sum_xx = sum(x * x for x, _ in clean)
    sum_xy = sum(x * y for x, y in clean)
    denom = n * sum_xx - sum_x * sum_x
    if abs(denom) < 1e-9:
        return None
    return round((n * sum_xy - sum_x * sum_y) / denom, 3)


@router.get("/session/{session_key}/strategy")
async def session_strategy(session_key: int) -> dict[str, Any]:
    """Tyre stints, pit stops, and stint degradation progression for a session."""
    client = _get_client()
    if client is None:
        return {"available": False, "reason": "openf1_unavailable", "source": "unavailable"}

    stints_raw, pit_raw, laps_raw, drivers_raw, positions_raw = await asyncio.gather(
        client.get_stints(session_key),
        client.get_pit(session_key),
        client.get_laps(session_key),
        client.get_drivers(session_key),
        client.get_position(session_key),
    )

    if not stints_raw and not drivers_raw:
        return {"available": False, "reason": "no_stint_data", "source": "unavailable"}

    latest_pos: dict[int, int] = {}
    for row in positions_raw:
        dn = row.get("driver_number")
        pos = row.get("position")
        if dn is not None and pos is not None:
            latest_pos[int(dn)] = int(pos)

    laps_by_driver: dict[int, dict[int, dict[str, Any]]] = {}
    max_lap = 1
    for lap in laps_raw:
        dn = lap.get("driver_number")
        ln = lap.get("lap_number")
        if dn is None or ln is None:
            continue
        num = int(dn)
        lap_num = int(ln)
        max_lap = max(max_lap, lap_num)
        laps_by_driver.setdefault(num, {})[lap_num] = lap

    stints_by_driver: dict[int, list[dict[str, Any]]] = {}
    for st in stints_raw:
        dn = st.get("driver_number")
        if dn is None:
            continue
        stints_by_driver.setdefault(int(dn), []).append(st)
        if st.get("lap_end"):
            max_lap = max(max_lap, int(st["lap_end"]))

    pit_by_driver: dict[int, list[dict[str, Any]]] = {}
    for p in pit_raw:
        dn = p.get("driver_number")
        if dn is None:
            continue
        pit_by_driver.setdefault(int(dn), []).append(
            {
                "lap_number": int(p.get("lap_number") or 0),
                "pit_duration": p.get("lane_duration") or p.get("pit_duration"),
                "stop_duration": p.get("stop_duration"),
            }
        )

    drivers_out: list[dict[str, Any]] = []
    seen: set[int] = set()
    for drv in drivers_raw:
        dn = drv.get("driver_number")
        if dn is None or int(dn) in seen:
            continue
        num = int(dn)
        seen.add(num)

        d_laps = laps_by_driver.get(num, {})
        raw_stints = sorted(
            stints_by_driver.get(num, []),
            key=lambda x: int(x.get("stint_number") or 0),
        )

        stints_out = []
        for idx, st in enumerate(raw_stints):
            l_start = int(st.get("lap_start") or 1)
            l_end = int(st.get("lap_end") or l_start)
            age_start = int(st.get("tyre_age_at_start") or 0)
            total_laps = max(1, l_end - l_start + 1)

            pace_points: list[tuple[int, float]] = []
            stint_laps = []
            for ln in range(l_start, l_end + 1):
                l_row = d_laps.get(ln)
                dur = l_row.get("lap_duration") if l_row else None
                is_out = bool(l_row.get("is_pit_out_lap")) if l_row else False
                if isinstance(dur, (int, float)) and dur > 0:
                    stint_laps.append(
                        {
                            "lap_number": ln,
                            "lap_duration": round(float(dur), 3),
                            "tyre_age": age_start + (ln - l_start),
                            "is_pit_out_lap": is_out,
                        }
                    )
                    if not is_out:
                        pace_points.append((ln - l_start, float(dur)))

            clean_durs = [y for _, y in pace_points]
            stints_out.append(
                {
                    "stint_number": int(st.get("stint_number") or (idx + 1)),
                    "compound": str(st.get("compound") or "UNKNOWN").upper(),
                    "lap_start": l_start,
                    "lap_end": l_end,
                    "total_laps": total_laps,
                    "tyre_age_at_start": age_start,
                    "is_fresh": age_start == 0,
                    "avg_pace_s": round(sum(clean_durs) / len(clean_durs), 3)
                    if clean_durs
                    else None,
                    "best_pace_s": round(min(clean_durs), 3) if clean_durs else None,
                    "deg_s_per_lap": _estimate_deg_slope(pace_points),
                    "laps": stint_laps,
                }
            )

        pits = sorted(pit_by_driver.get(num, []), key=lambda x: x["lap_number"])
        drivers_out.append(
            {
                "driver_number": num,
                "code": drv.get("name_acronym") or str(num),
                "full_name": drv.get("full_name") or str(num),
                "team_name": drv.get("team_name") or "Unknown",
                "team_colour": drv.get("team_colour") or "71717a",
                "position": latest_pos.get(num),
                "stints": stints_out,
                "pit_stops": pits,
            }
        )

    drivers_out.sort(
        key=lambda d: (
            d["position"] if d["position"] is not None else 999,
            d["driver_number"],
        )
    )
    for idx, d in enumerate(drivers_out):
        if d["position"] is None:
            d["position"] = idx + 1

    return {
        "available": True,
        "source": "openf1",
        "session_key": session_key,
        "max_lap": max_lap,
        "drivers": drivers_out,
    }


def _classify_race_control(row: dict[str, Any]) -> tuple[str, str]:
    """Return (event_type, filter_group) for an OpenF1 race_control row."""
    flag = str(row.get("flag") or "").upper()
    cat = str(row.get("category") or "").upper()
    msg = str(row.get("message") or "").upper()

    if "SAFETY CAR" in cat or "SAFETY CAR" in msg or "SC " in msg:
        if "VIRTUAL" in msg or "VSC" in msg:
            return "VSC", "flags_sc"
        return "SAFETY_CAR", "flags_sc"
    if flag == "RED" or "RED FLAG" in msg:
        return "RED", "flags_sc"
    if flag == "DOUBLE YELLOW" or "DOUBLE YELLOW" in msg:
        return "DOUBLE_YELLOW", "flags_sc"
    if flag == "YELLOW" or "YELLOW" in msg:
        return "YELLOW", "flags_sc"
    if flag == "CHEQUERED" or "CHECKERED" in msg or "CHEQUERED" in msg:
        return "CHECKERED", "flags_sc"
    if flag == "BLUE":
        return "BLUE", "flags_sc"
    if flag == "GREEN" or "GREEN LIGHT" in msg or "TRACK CLEAR" in msg:
        return "GREEN", "flags_sc"
    if "TRACK LIMIT" in msg or "DELETED" in msg:
        return "TRACK_LIMITS", "track_limits"
    if (
        flag == "BLACK AND WHITE"
        or "PENALTY" in msg
        or "INVESTIGATION" in msg
        or "NOTED" in msg
        or "STEWARDS" in msg
    ):
        ev = "PENALTY" if "PENALTY" in msg or flag == "BLACK AND WHITE" else "INVESTIGATION"
        return ev, "investigations"
    return "INFO", "other"


@router.get("/session/{session_key}/comms")
async def session_comms(session_key: int) -> dict[str, Any]:
    """Team radio clips and race control feed for a completed session."""
    client = _get_client()
    if client is None:
        return {"available": False, "reason": "openf1_unavailable", "source": "unavailable"}

    radio_raw, rc_raw, drivers_raw, sessions = await asyncio.gather(
        client.get_team_radio(session_key),
        client.get_race_control(session_key),
        client.get_drivers(session_key),
        client.get_sessions(session_key=session_key, ttl=3600.0),
    )

    driver_map: dict[int, dict[str, Any]] = {}
    for drv in drivers_raw:
        dn = drv.get("driver_number")
        if dn is None:
            continue
        num = int(dn)
        driver_map.setdefault(
            num,
            {
                "driver_number": num,
                "code": drv.get("name_acronym") or str(num),
                "full_name": drv.get("full_name") or str(num),
                "team_name": drv.get("team_name") or "Unknown",
                "team_colour": drv.get("team_colour") or "71717a",
                "headshot_url": drv.get("headshot_url"),
            },
        )

    radio_out = []
    for idx, row in enumerate(radio_raw):
        dn = row.get("driver_number")
        num = int(dn) if dn is not None else None
        meta = driver_map.get(num, {}) if num is not None else {}
        recording_url = (row.get("recording_url") or "").strip() or None
        radio_out.append(
            {
                "id": f"{session_key}-{idx}-{num or 0}",
                "date": row.get("date"),
                "driver_number": num,
                "code": meta.get("code") or (str(num) if num else "TEAM"),
                "full_name": meta.get("full_name") or "Team Radio",
                "team_name": meta.get("team_name") or "",
                "team_colour": meta.get("team_colour") or "71717a",
                "headshot_url": meta.get("headshot_url"),
                "recording_url": recording_url,
            }
        )
    radio_out.sort(key=lambda r: str(r.get("date") or ""))

    rc_out = []
    banner_status = "GREEN"
    banner_message = "Track clear"
    for idx, row in enumerate(rc_raw):
        event_type, filter_group = _classify_race_control(row)
        item = {
            "id": f"rc-{session_key}-{idx}",
            "date": row.get("date"),
            "lap_number": row.get("lap_number"),
            "category": row.get("category"),
            "flag": row.get("flag"),
            "scope": row.get("scope"),
            "sector": row.get("sector"),
            "driver_number": row.get("driver_number"),
            "message": row.get("message") or "",
            "event_type": event_type,
            "filter_group": filter_group,
        }
        rc_out.append(item)
        if filter_group == "flags_sc" and event_type != "BLUE":
            banner_status = event_type
            banner_message = item["message"] or event_type

    return {
        "available": True,
        "source": "openf1",
        "session": sessions[0] if sessions else {},
        "drivers": sorted(driver_map.values(), key=lambda d: d["driver_number"]),
        "flag_banner": {"status": banner_status, "message": banner_message},
        "radio": radio_out,
        "race_control": rc_out,
    }
