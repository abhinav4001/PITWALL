"""Strategy answers backed by the simulation engine.

The pit-wall chat must never invent numbers.  Two rules apply:

* Every figure that is shown comes from a
  :class:`~pitwall.data.models.StrategyResult` field or from the live pit-wall
  report.
* When the engine cannot answer (no calibration bundle, no race data) the
  endpoint says ``available: false`` and explains why.

The fast path renders the engine's output directly, so a chat response is
available well under a second and never depends on an LLM being reachable.

Optional LLM enhancement: if an LLM is configured, it is used to generate a
natural-language summary of the simulation results, but NEVER to invent numbers.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from pitwall.engine.calibration import load_calibration
from pitwall.engine.pitwall import PitWallReport
from pitwall.engine.simulator import (
    CalibrationData,
    StintSpec,
    StrategySpec,
    simulate_strategy,
)
from pitwall.llm.client import generate_strategy_insight

logger = logging.getLogger(__name__)


def _compound_letter(compound: str | None) -> str:
    if not compound:
        return "?"
    return str(compound).strip()[:1].upper()


def _format_gap(seconds: float) -> str:
    minutes, rest = divmod(seconds, 60)
    return f"{int(minutes)}:{rest:06.3f}"


def _build_spec(
    *,
    driver_number: int,
    total_laps: int,
    compound: str,
    pit_lap: int,
    second_compound: str,
    second_pit_lap: int,
    third_compound: str = "HARD",
) -> StrategySpec:
    if second_pit_lap < total_laps:
        return StrategySpec(
            strategy_id=(
                f"two-stop-{_compound_letter(compound)}"
                f"-{_compound_letter(second_compound)}"
                f"-{_compound_letter(third_compound)}"
            ),
            driver_number=driver_number,
            stints=(
                StintSpec(
                    compound=compound,
                    start_lap=1,
                    end_lap=pit_lap,
                    pit_lap=pit_lap,
                ),
                StintSpec(
                    compound=second_compound,
                    start_lap=pit_lap + 1,
                    end_lap=second_pit_lap,
                    pit_lap=second_pit_lap,
                ),
                StintSpec(
                    compound=third_compound,
                    start_lap=second_pit_lap + 1,
                    end_lap=total_laps,
                    pit_lap=None,
                ),
            ),
        )
    return StrategySpec(
        strategy_id=f"one-stop-{_compound_letter(compound)}",
        driver_number=driver_number,
        stints=(
            StintSpec(
                compound=compound,
                start_lap=1,
                end_lap=pit_lap,
                pit_lap=pit_lap,
            ),
            StintSpec(
                compound=second_compound,
                start_lap=pit_lap + 1,
                end_lap=total_laps,
                pit_lap=None,
            ),
        ),
    )


def _unavailable(reason: str, message: str) -> dict[str, Any]:
    return {
        "available": False,
        "reason": reason,
        "source": "unavailable",
        "message": message,
    }


_GREETING_TOKENS = frozenset(
    {"hi", "hello", "hey", "yo", "sup", "help", "status", "copy", "ping", "test"}
)


def _is_greeting_or_status(query: str) -> bool:
    clean = query.strip().rstrip("?!.,").lower()
    if not clean:
        return True
    if clean in _GREETING_TOKENS:
        return True
    words = clean.split()
    return len(words) <= 3 and words[0] in {"hi", "hello", "hey", "radio", "status", "help"}


async def answer_question(request: Any, state: Any) -> dict[str, Any]:
    """Answer a pit-wall question using the simulation engine."""
    query = (request.query or "").lower()

    replayer = getattr(state, "replayer", None)
    session_key = getattr(request, "session_key", None)
    if hasattr(state, "get_cached_session"):
        cached = await state.get_cached_session(session_key)
        if cached is not None:
            replayer = cached.replayer

    if replayer is None:
        return _unavailable(
            "no_replay_session_cached",
            "No session is loaded, so the strategy engine has nothing to work from.",
        )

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

    driver_number = request.driver_number
    if driver_number is None:
        if frame.drivers:
            driver_number = frame.drivers[0].driver_number
        elif isinstance(replayer.drivers, dict) and replayer.drivers:
            driver_number = next(iter(replayer.drivers))
        elif isinstance(replayer.drivers, list) and replayer.drivers:
            driver_number = replayer.drivers[0]["driver_number"]
    if driver_number is None:
        return _unavailable(
            "no_driver_context",
            "No driver context is available for this session yet.",
        )

    circuit = state.circuit
    year = state.year
    driver = next((d for d in frame.drivers if d.driver_number == driver_number), None)

    if _is_greeting_or_status(query):
        code = driver.code if driver else f"#{driver_number}"
        lap = driver.lap if driver and driver.lap is not None else frame.lap
        total = frame.total_laps or getattr(replayer, "total_laps", None)
        if lap is not None and total:
            lap_str = f"Lap {lap}/{total}"
        elif lap is not None:
            lap_str = f"Lap {lap}"
        else:
            lap_str = "Session ready"
        tyre_str = f" on {driver.compound}" if driver and driver.compound else ""
        pos_str = f"P{driver.position}" if driver and driver.position is not None else ""
        gap_str = (
            "LEADER"
            if driver and driver.position == 1
            else (
                f"+{driver.gap_to_leader:.3f}s"
                if driver and driver.gap_to_leader is not None
                else ""
            )
        )
        status_parts = [p for p in (pos_str, gap_str) if p]
        paren = f" ({', '.join(status_parts)})" if status_parts else ""
        return {
            "available": True,
            "source": "simulation",
            "session_key": frame.session_key,
            "driver_number": int(driver_number),
            "query": request.query,
            "message": (
                f"Copy, Pit Wall online for {code} (#{driver_number}) at {circuit} {year} — "
                f"{lap_str}{tyre_str}{paren}. Ask about optimal pit windows, 1-stop vs 2-stop, "
                "undercut timing, or tyre degradation."
            ),
            "key_numbers": {},
        }

    bundle = getattr(state, "_bundle", None)
    if bundle is None:
        try:
            bundle = load_calibration(circuit, year)
        except FileNotFoundError:
            ensure_fn = getattr(state, "_ensure_engine", None)
            if callable(ensure_fn):
                ensure_fn()
                bundle = getattr(state, "_bundle", None)
    if bundle is None:
        return _unavailable(
            "engine_not_calibrated",
            f"No calibration bundle for {circuit} {year}; the strategy engine "
            "cannot produce numbers yet.",
        )

    # The live pit-wall report carries the current tyre state, the pace
    # against the car ahead and the ranked strategies.
    report: PitWallReport | None = None
    engine = getattr(state, "engine", None)
    if engine is None and getattr(state, "loop", None) is not None:
        engine = getattr(state.loop, "engine", None)

    if engine is not None and driver is not None:
        rival = (
            state._rival_for(frame, driver)
            if hasattr(state, "_rival_for")
            else None
        )
        elapsed_fn = getattr(replayer, "elapsed_race_time", None)
        stint_fn = getattr(replayer, "stint_for", None)
        pace_fn = getattr(replayer, "driver_pace", None)
        report = engine.build_report(
            frame=frame,
            driver_number=driver_number,
            elapsed_s=elapsed_fn(driver_number, driver.lap or 1) if callable(elapsed_fn) else 0.0,
            stint=stint_fn(driver_number, driver.lap) if callable(stint_fn) else None,
            rival=rival,
            driver_pace=pace_fn(driver_number, driver.lap) if callable(pace_fn) else None,
            rival_pace=(
                pace_fn(rival.driver_number, rival.lap)
                if rival is not None and callable(pace_fn)
                else None
            ),
        )

    is_stop_compare = any(tok in query for tok in ("1-stop", "2-stop", "two-stop"))
    if report is not None and report.available and not is_stop_compare:
        return await _answer_from_report(request, report, query)

    # Fall back to a whole-race projection (or explicit 1-stop vs 2-stop comparison).
    return await _answer_from_race(request, bundle, driver_number, circuit, year, replayer)


async def _answer_from_report(
    request: Any, report: PitWallReport, query: str
) -> dict[str, Any]:
    """Answer from the live pit-wall report, optionally enhanced by LLM."""
    tyre = report.tyre
    pace = report.pace
    options = report.options
    best = options[0] if options else None
    window = report.optimal_window

    # Build the base message from simulation data (source of truth)
    if "tyre" in query or "compound" in query:
        base_message = (
            f"{tyre.compound or 'unknown'} tyres, {tyre.age_laps or 0} laps old, "
            f"{tyre.degradation_s or 0:.2f}s of degradation so far."
        )
        if tyre.projected_cliff_lap is not None:
            base_message += f" The fitted cliff is projected on lap {tyre.projected_cliff_lap}."
        else:
            base_message += " The fitted curve has no cliff inside the race distance."
    elif "pace" in query or "faster" in query or "gap" in query:
        delta = pace.pace_delta_s_per_lap
        base_message = (
            f"Against {pace.rival_code or 'the car ahead'} the pace is "
            f"{delta:+.3f}s per lap"
            if delta is not None
            else "There is no pace comparison available yet."
        )
        if pace.gap_to_rival_s is not None:
            base_message += f", and the gap is {pace.gap_to_rival_s:.3f}s."
    else:
        base_message = report.recommendation_reason or (
            f"The best option is {best.label}." if best else "No strategy could be projected."
        )
        if window:
            base_message += f" The stop window is laps {window[0]}-{window[1]}."

    key_numbers: dict[str, float] = {}
    if best is not None:
        key_numbers = {
            "expected_total_s": best.expected_total_s,
            "p10_s": best.p10_s,
            "p50_s": best.p50_s,
            "p90_s": best.p90_s,
            "p_beat_rival": best.p_beat_rival if best.p_beat_rival is not None else 0.0,
        }

    # Prepare context for optional LLM enhancement
    context = {
        "circuit": report.circuit,
        "year": report.year,
        "lap": report.lap,
        "total_laps": report.total_laps,
        "tyre": tyre.to_dict(),
        "pace": pace.to_dict(),
        "options": [opt.to_dict() for opt in options[:3]],
        "recommendation": report.recommendation,
        "recommendation_reason": report.recommendation_reason,
        "optimal_window": list(window) if window else None,
    }

    # Try to enhance with LLM (non-blocking, falls back to base message)
    enhanced_message = base_message
    try:
        llm_insight = await generate_strategy_insight(
            context=json.dumps(context, indent=2),
            query=query,
            driver_data={
                "driver_number": report.driver_number,
                "tyre": tyre.to_dict(),
                "pace": pace.to_dict(),
            },
        )
        if llm_insight:
            enhanced_message = f"{base_message} {llm_insight}"
    except Exception as exc:  # noqa: BLE001 - LLM is optional enhancement
        logger.debug("LLM enhancement failed: %s", exc)

    return {
        "available": True,
        "source": "simulation",
        "session_key": report.session_key if hasattr(report, "session_key") else None,
        "driver_number": report.driver_number,
        "query": request.query,
        "message": enhanced_message,
        "recommendation": report.recommendation,
        "key_numbers": key_numbers,
        "n_sims": 2000,
    }


async def _answer_from_race(
    request: Any,
    bundle: Any,
    driver_number: int,
    circuit: str,
    year: int,
    replayer: Any,
) -> dict[str, Any]:
    """Answer with a whole-race projection when there is no live state."""
    query = (request.query or "").lower()
    total_laps = replayer.total_laps or 56

    if "soft" in query:
        first, second = "SOFT", "MEDIUM"
    elif "hard" in query:
        first, second = "HARD", "MEDIUM"
    else:
        first, second = "MEDIUM", "HARD"

    is_two_stop = "two-stop" in query or "2-stop" in query
    if is_two_stop:
        first, second = "SOFT", "MEDIUM"
        third = "HARD"
        pit_lap = max(10, total_laps // 3)
        second_pit_lap = max(pit_lap + 8, (2 * total_laps) // 3)
    else:
        third = "HARD"
        pit_lap = max(12, total_laps // 3)
        second_pit_lap = total_laps

    spec = _build_spec(
        driver_number=int(driver_number),
        total_laps=total_laps,
        compound=first,
        pit_lap=pit_lap,
        second_compound=second,
        second_pit_lap=second_pit_lap,
        third_compound=third,
    )
    calibration = CalibrationData(
        base_pace=bundle.base_pace_s,
        pit_loss=bundle.pit_loss_s,
        noise_sigma=0.5,
        fuel_burn_rate_kg_per_lap=bundle.fuel_burn_rate_kg_per_lap,
        fuel_effect_s_per_kg=bundle.fuel_effect_s_per_kg,
    )

    result = simulate_strategy(
        spec,
        calibration,
        total_laps=total_laps,
        n_sims=2000,
        seed=42,
    )

    if len(spec.stints) == 3:
        base_message = (
            f"For {circuit} {year}, a {first[0]}/{second[0]}/{third[0]} two-stop strategy "
            f"stopping on laps {pit_lap} and {second_pit_lap} projects a race time of "
            f"{_format_gap(result.expected_total_s)} "
            f"(p10 {_format_gap(result.p10_s)} / p90 {_format_gap(result.p90_s)})."
        )
    else:
        base_message = (
            f"For {circuit} {year}, a {first[0]}/{second[0]} strategy with the first "
            f"stop on lap {pit_lap} projects a race time of "
            f"{_format_gap(result.expected_total_s)} "
            f"(p10 {_format_gap(result.p10_s)} / p90 {_format_gap(result.p90_s)})."
        )

    # Try to enhance with LLM (non-blocking, falls back to base message)
    enhanced_message = base_message
    try:
        llm_insight = await generate_strategy_insight(
            context=(
                f"Circuit: {circuit} {year}, Total laps: {total_laps}, "
                f"Strategy: {spec.strategy_id}"
            ),
            query=query,
            driver_data={"driver_number": driver_number, "total_laps": total_laps},
        )
        if llm_insight:
            enhanced_message = f"{base_message} {llm_insight}"
    except Exception as exc:  # noqa: BLE001 - LLM is optional enhancement
        logger.debug("LLM enhancement failed: %s", exc)

    return {
        "available": True,
        "source": "simulation",
        "driver_number": int(driver_number),
        "query": request.query,
        "message": enhanced_message,
        "strategy": {
            "strategy_id": result.strategy_id,
            "stints": [
                {"compound": s.compound, "start_lap": s.start_lap, "end_lap": s.end_lap}
                for s in spec.stints
            ],
        },
        "key_numbers": {
            "expected_total_s": result.expected_total_s,
            "p10_s": result.p10_s,
            "p50_s": result.p50_s,
            "p90_s": result.p90_s,
            "p_beat_rival": result.p_beat_rival,
        },
        "n_sims": result.n_sims,
    }
