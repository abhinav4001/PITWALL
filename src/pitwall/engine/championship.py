"""Dynamic F1 World Championship standings, mathematical eligibility & title probability engine.

Computes Drivers' and Constructors' standings from Jolpica-F1, remaining
Grand Prix + Sprint calendar, position deltas vs. the previous round,
mathematical title status (``clinched`` / ``in_contention`` / ``eliminated``),
and weighted Monte-Carlo title probabilities.
"""

from __future__ import annotations

import asyncio
from functools import lru_cache
from typing import TYPE_CHECKING, Any

import numpy as np
from pydantic import BaseModel

if TYPE_CHECKING:
    from pitwall.data.jolpica import JolpicaClient

DRIVER_NUMBERS: dict[str, int] = {
    "ANT": 12,
    "RUS": 63,
    "HAM": 44,
    "VER": 3,
    "LEC": 16,
    "NOR": 1,
    "PIA": 81,
    "HAD": 6,
    "LAW": 30,
    "GAS": 10,
    "LIN": 41,
    "COL": 43,
    "BEA": 87,
    "HUL": 27,
    "BOR": 5,
    "OCO": 31,
    "ALO": 14,
    "SAI": 55,
    "ALB": 23,
    "TSU": 22,
    "STR": 18,
    "BOT": 77,
    "PER": 11,
}

POINTS_PER_RACE = 25
POINTS_PER_SPRINT = 8
CONSTRUCTOR_POINTS_PER_RACE = 43  # 25 + 18
CONSTRUCTOR_POINTS_PER_SPRINT = 15  # 8 + 7

GP_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]
SPRINT_POINTS = [8, 7, 6, 5, 4, 3, 2, 1]


class DriverStanding(BaseModel):
    position: int
    position_delta: int = 0
    driver_number: int
    code: str
    name: str
    team: str
    team_logo_svg: str
    points: float
    wins: int
    podiums: int
    gap_to_leader: float = 0.0
    title_status: str = "in_contention"
    title_probability: float
    scenario_summary: str
    required_results: list[str]
    is_champion: bool = False


class ConstructorStanding(BaseModel):
    position: int
    position_delta: int = 0
    team_name: str
    team_logo_svg: str
    points: float
    wins: int
    podiums: int
    gap_to_leader: float = 0.0
    title_status: str = "in_contention"
    title_probability: float = 0.0
    is_champion: bool = False


# Fallback snapshot if Jolpica-F1 is unreachable
_RAW_STANDINGS: list[tuple[str, str, str, str, int, int, int]] = [
    ("ANT", "Kimi Antonelli", "Mercedes", "MERCEDES", 392, 9, 16),
    ("RUS", "George Russell", "Mercedes", "MERCEDES", 238, 3, 8),
    ("HAM", "Lewis Hamilton", "Ferrari", "FERRARI", 229, 1, 6),
    ("VER", "Max Verstappen", "Red Bull", "REDBULL", 221, 2, 9),
    ("LEC", "Charles Leclerc", "Ferrari", "FERRARI", 215, 1, 5),
    ("NOR", "Lando Norris", "McLaren", "MCLAREN", 201, 2, 5),
    ("PIA", "Oscar Piastri", "McLaren", "MCLAREN", 138, 0, 2),
    ("HAD", "Isack Hadjar", "Red Bull", "REDBULL", 97, 0, 2),
    ("LAW", "Liam Lawson", "RB", "VCARB", 75, 0, 0),
    ("GAS", "Pierre Gasly", "Alpine", "ALPINE", 41, 0, 0),
    ("LIN", "Arvid Lindblad", "RB", "VCARB", 38, 0, 0),
    ("COL", "Franco Colapinto", "Alpine", "ALPINE", 27, 0, 0),
    ("BEA", "Oliver Bearman", "Haas", "HAAS", 23, 0, 0),
    ("HUL", "Nico Hulkenberg", "Audi", "AUDI", 13, 0, 0),
    ("BOR", "Gabriel Bortoleto", "Audi", "AUDI", 10, 0, 0),
    ("OCO", "Esteban Ocon", "Haas", "HAAS", 7, 0, 0),
    ("ALO", "Fernando Alonso", "Aston Martin", "ASTON", 7, 0, 0),
    ("SAI", "Carlos Sainz Jr.", "Williams", "WILLIAMS", 7, 0, 0),
    ("ALB", "Alexander Albon", "Williams", "WILLIAMS", 5, 0, 0),
    ("TSU", "Yuki Tsunoda", "RB", "VCARB", 1, 0, 0),
]

_RAW_CONSTRUCTORS: list[tuple[str, str, int, int, int]] = [
    ("Mercedes", "MERCEDES", 630, 12, 24),
    ("Ferrari", "FERRARI", 444, 2, 11),
    ("McLaren", "MCLAREN", 339, 2, 7),
    ("Red Bull", "REDBULL", 332, 2, 11),
    ("RB", "VCARB", 100, 0, 0),
    ("Alpine", "ALPINE", 68, 0, 0),
    ("Haas", "HAAS", 30, 0, 0),
    ("Audi", "AUDI", 23, 0, 0),
    ("Williams", "WILLIAMS", 12, 0, 0),
    ("Aston Martin", "ASTON", 7, 0, 0),
    ("Cadillac", "CADILLAC", 0, 0, 0),
]

ROUNDS_REMAINING = 6
ROUNDS_COMPLETED = 17


def _team_logo_key(team_name: str) -> str:
    lower = team_name.lower()
    if "mercedes" in lower:
        return "MERCEDES"
    if "ferrari" in lower:
        return "FERRARI"
    if "mclaren" in lower:
        return "MCLAREN"
    if "red bull" in lower and "racing" not in lower:
        return "REDBULL"
    if "rb" in lower or "racing bulls" in lower:
        return "VCARB"
    if "aston" in lower:
        return "ASTON"
    if "alpine" in lower:
        return "ALPINE"
    if "williams" in lower:
        return "WILLIAMS"
    if "haas" in lower:
        return "HAAS"
    if "audi" in lower or "sauber" in lower:
        return "AUDI"
    if "cadillac" in lower:
        return "CADILLAC"
    return "F1"


def _compute_title_probabilities(
    points: list[float],
    wins: list[int],
    remaining_races: int,
    remaining_sprints: int,
    *,
    is_constructor: bool = False,
) -> tuple[list[str], list[float]]:
    """Compute mathematical title status and dynamic Monte-Carlo probabilities."""
    n = len(points)
    if n == 0:
        return [], []

    max_per_gp = CONSTRUCTOR_POINTS_PER_RACE if is_constructor else POINTS_PER_RACE
    max_per_sprint = CONSTRUCTOR_POINTS_PER_SPRINT if is_constructor else POINTS_PER_SPRINT
    max_remaining = remaining_races * max_per_gp + remaining_sprints * max_per_sprint

    leader_pts = points[0]
    second_pts = points[1] if n > 1 else 0.0
    clinched = (leader_pts - second_pts) > max_remaining or remaining_races == 0

    statuses: list[str] = []
    for i, pts in enumerate(points):
        if i == 0 and clinched:
            statuses.append("clinched")
        elif clinched or (leader_pts - pts) > max_remaining:
            statuses.append("eliminated")
        else:
            statuses.append("in_contention")

    if clinched:
        probs = [100.0 if i == 0 else 0.0 for i in range(n)]
        return statuses, probs

    contender_indices = [i for i, st in enumerate(statuses) if st == "in_contention"]
    if len(contender_indices) <= 1:
        probs = [100.0 if i == 0 else 0.0 for i in range(n)]
        return statuses, probs

    # Weighted Monte-Carlo simulation over remaining GP + Sprint weekends
    rng = np.random.default_rng(20261129)
    n_sims = 12000
    pts_arr = np.array(points, dtype=float)
    # Pace weight derived from current points + win bonus so front-runners have realistic odds
    weights = np.maximum(1.0, pts_arr + np.array(wins, dtype=float) * 8.0)

    gp_award = np.zeros(n)
    if is_constructor:
        # Constructor scores ~two cars per GP
        for pos, val in enumerate([35.0, 26.0, 20.0, 14.0, 10.0, 7.0, 4.0, 2.0, 1.0, 0.5]):
            if pos < n:
                gp_award[pos] = val
    else:
        for pos, val in enumerate(GP_POINTS):
            if pos < n:
                gp_award[pos] = float(val)

    sprint_award = np.zeros(n)
    if is_constructor:
        for pos, val in enumerate([13.0, 10.0, 7.0, 5.0, 3.0, 2.0, 1.0]):
            if pos < n:
                sprint_award[pos] = val
    else:
        for pos, val in enumerate(SPRINT_POINTS):
            if pos < n:
                sprint_award[pos] = float(val)

    totals = np.tile(pts_arr, (n_sims, 1))
    rows = np.arange(n_sims)
    log_w = np.log(weights)

    for _ in range(remaining_races):
        # Plackett-Luce / Gumbel-max weighted race order
        gumbel = -np.log(-np.log(np.clip(rng.random((n_sims, n)), 1e-9, 1.0 - 1e-9)))
        order = np.argsort(-(log_w + gumbel), axis=1)
        for pos in range(min(n, 10)):
            totals[rows, order[:, pos]] += gp_award[pos]

    for _ in range(remaining_sprints):
        gumbel = -np.log(-np.log(np.clip(rng.random((n_sims, n)), 1e-9, 1.0 - 1e-9)))
        order = np.argsort(-(log_w + gumbel), axis=1)
        for pos in range(min(n, 8)):
            totals[rows, order[:, pos]] += sprint_award[pos]

    # Only mathematically eligible contenders can win
    for i in range(n):
        if statuses[i] == "eliminated":
            totals[:, i] = -1.0

    winners = np.argmax(totals, axis=1)
    counts = np.bincount(winners, minlength=n)
    probs = [round(float(c / n_sims * 100.0), 1) for c in counts]
    return statuses, probs


def _title_probabilities(points: list[int], rounds_remaining: int) -> list[float]:
    """Legacy signature wrapper kept for compatibility."""
    _, probs = _compute_title_probabilities(
        [float(p) for p in points],
        [0] * len(points),
        rounds_remaining,
        0,
    )
    return probs


def _required_results(
    points: float,
    leader_points: float,
    remaining_races: int,
    status: str,
) -> list[str]:
    if status == "clinched":
        return [
            "Mathematically clinched the World Championship.",
            "Lead exceeds maximum remaining points available.",
        ]
    if status == "eliminated":
        return [
            f"Mathematically eliminated ({leader_points - points:.0f} pts behind leader).",
        ]
    gap = leader_points - points
    if gap <= 0:
        return [
            "Hold the championship lead across the remaining rounds.",
        ]
    needed = gap / max(remaining_races, 1)
    return [
        f"Close a {gap:.0f}-point gap to the championship leader.",
        f"Outscore the leader by {needed:.1f} points per remaining round.",
    ]


async def compute_championship_hub(
    jolpica: JolpicaClient | None,
    year: int | str = "current",
) -> dict[str, Any]:
    """Compute live Drivers' & Constructors' Championship Hub from Jolpica-F1."""
    if jolpica is None:
        return _fallback_hub()

    driver_res, constructor_res, schedule = await asyncio.gather(
        jolpica.get_driver_standings(year),
        jolpica.get_constructor_standings(year),
        jolpica.get_season_schedule(year),
    )

    raw_drivers = driver_res.get("standings") or []
    raw_constructors = constructor_res.get("standings") or []
    if not raw_drivers or not raw_constructors:
        return _fallback_hub()

    season = str(driver_res.get("season") or year)
    completed_round = int(driver_res.get("round") or 0)
    total_rounds = len(schedule) if schedule else completed_round
    remaining_races_list = [
        r for r in schedule if int(r.get("round") or 0) > completed_round
    ]
    remaining_races = len(remaining_races_list)
    remaining_sprints = sum(1 for r in remaining_races_list if isinstance(r.get("Sprint"), dict))

    # Fetch previous round standings for position delta / trend
    prev_driver_pos: dict[str, int] = {}
    prev_constructor_pos: dict[str, int] = {}
    if completed_round > 1:
        prev_d, prev_c = await asyncio.gather(
            jolpica.get_driver_standings(season, round_num=completed_round - 1, ttl=3600.0),
            jolpica.get_constructor_standings(season, round_num=completed_round - 1, ttl=3600.0),
        )
        for idx, row in enumerate(prev_d.get("standings") or []):
            drv = row.get("Driver") or {}
            code = drv.get("code") or drv.get("driverId")
            if code:
                prev_driver_pos[str(code)] = int(row.get("position") or (idx + 1))
        for idx, row in enumerate(prev_c.get("standings") or []):
            cid = (row.get("Constructor") or {}).get("constructorId")
            if cid:
                prev_constructor_pos[str(cid)] = int(row.get("position") or (idx + 1))

    # Build Driver Standings
    d_points = [float(r.get("points") or 0) for r in raw_drivers]
    d_wins = [int(r.get("wins") or 0) for r in raw_drivers]
    d_statuses, d_probs = _compute_title_probabilities(
        d_points, d_wins, remaining_races, remaining_sprints, is_constructor=False
    )
    d_leader_pts = d_points[0] if d_points else 0.0

    drivers_out: list[DriverStanding] = []
    for i, row in enumerate(raw_drivers):
        drv = row.get("Driver") or {}
        constructors = row.get("Constructors") or [{}]
        team_name = str((constructors[0] if constructors else {}).get("name") or "Unknown")
        code = str(drv.get("code") or drv.get("driverId", "DRV")[:3]).upper()
        name = f"{drv.get('givenName', '')} {drv.get('familyName', '')}".strip() or code
        pos = int(row.get("position") or (i + 1))
        prev_pos = prev_driver_pos.get(code, prev_driver_pos.get(str(drv.get("driverId")), pos))
        delta = prev_pos - pos
        pts = d_points[i]
        wins = d_wins[i]
        status = d_statuses[i]
        prob = d_probs[i]
        is_champ = status == "clinched"
        gap = round(d_leader_pts - pts, 1)

        if is_champ:
            summary = (
                f"Clinched the {season} World Drivers' Championship with {pts:g} pts "
                f"({wins} wins), {d_leader_pts - (d_points[1] if len(d_points) > 1 else 0):g} "
                f"pts clear with {remaining_races} round(s) remaining."
            )
        elif status == "eliminated":
            summary = f"{pts:g} pts · {gap:g} pts behind leader (mathematically eliminated)."
        else:
            summary = f"{pts:g} pts · {gap:g} pts behind leader · {prob:.1f}% title probability."

        drivers_out.append(
            DriverStanding(
                position=pos,
                position_delta=delta,
                driver_number=int(drv.get("permanentNumber") or DRIVER_NUMBERS.get(code, 0)),
                code=code,
                name=name,
                team=team_name,
                team_logo_svg=_team_logo_key(team_name),
                points=pts,
                wins=wins,
                podiums=wins,  # Jolpica standings do not expose total podiums directly
                gap_to_leader=gap,
                title_status=status,
                title_probability=prob,
                scenario_summary=summary,
                required_results=_required_results(pts, d_leader_pts, remaining_races, status),
                is_champion=is_champ,
            )
        )

    # Build Constructor Standings
    c_points = [float(r.get("points") or 0) for r in raw_constructors]
    c_wins = [int(r.get("wins") or 0) for r in raw_constructors]
    c_statuses, c_probs = _compute_title_probabilities(
        c_points, c_wins, remaining_races, remaining_sprints, is_constructor=True
    )
    c_leader_pts = c_points[0] if c_points else 0.0

    constructors_out: list[ConstructorStanding] = []
    for i, row in enumerate(raw_constructors):
        con = row.get("Constructor") or {}
        cid = str(con.get("constructorId") or "")
        team_name = str(con.get("name") or "Unknown")
        pos = int(row.get("position") or (i + 1))
        prev_pos = prev_constructor_pos.get(cid, pos)
        pts = c_points[i]
        constructors_out.append(
            ConstructorStanding(
                position=pos,
                position_delta=prev_pos - pos,
                team_name=team_name,
                team_logo_svg=_team_logo_key(team_name),
                points=pts,
                wins=c_wins[i],
                podiums=c_wins[i],
                gap_to_leader=round(c_leader_pts - pts, 1),
                title_status=c_statuses[i],
                title_probability=c_probs[i],
                is_champion=(c_statuses[i] == "clinched"),
            )
        )

    max_driver_pts = remaining_races * POINTS_PER_RACE + remaining_sprints * POINTS_PER_SPRINT
    max_constructor_pts = (
        remaining_races * CONSTRUCTOR_POINTS_PER_RACE
        + remaining_sprints * CONSTRUCTOR_POINTS_PER_SPRINT
    )

    return {
        "available": True,
        "source": "jolpica",
        "season": season,
        "rounds_completed": completed_round,
        "total_rounds": total_rounds,
        "rounds_remaining": remaining_races,
        "sprints_remaining": remaining_sprints,
        "max_driver_points_remaining": max_driver_pts,
        "max_constructor_points_remaining": max_constructor_pts,
        "drivers": [d.model_dump() for d in drivers_out],
        "constructors": [c.model_dump() for c in constructors_out],
    }


def _fallback_hub() -> dict[str, Any]:
    drivers = get_2026_driver_standings()
    constructors = get_2026_constructor_standings()
    return {
        "available": True,
        "source": "fallback",
        "season": "2026",
        "rounds_completed": ROUNDS_COMPLETED,
        "total_rounds": ROUNDS_COMPLETED + ROUNDS_REMAINING,
        "rounds_remaining": ROUNDS_REMAINING,
        "sprints_remaining": 0,
        "max_driver_points_remaining": ROUNDS_REMAINING * POINTS_PER_RACE,
        "max_constructor_points_remaining": ROUNDS_REMAINING * CONSTRUCTOR_POINTS_PER_RACE,
        "drivers": [d.model_dump() for d in drivers],
        "constructors": [c.model_dump() for c in constructors],
    }


@lru_cache(maxsize=1)
def _cached_driver_standings() -> tuple[DriverStanding, ...]:
    ordered = sorted(_RAW_STANDINGS, key=lambda row: (-row[4], row[0]))
    points = [float(row[4]) for row in ordered]
    wins = [row[5] for row in ordered]
    statuses, probs = _compute_title_probabilities(points, wins, ROUNDS_REMAINING, 0)
    leader_points = points[0]

    standings: list[DriverStanding] = []
    for index, (code, name, team, logo, pts, w, podiums) in enumerate(ordered):
        status = statuses[index]
        is_champ = status == "clinched"
        standings.append(
            DriverStanding(
                position=index + 1,
                position_delta=0,
                driver_number=DRIVER_NUMBERS.get(code, 0),
                code=code,
                name=name,
                team=team,
                team_logo_svg=logo,
                points=float(pts),
                wins=w,
                podiums=podiums,
                gap_to_leader=float(leader_points - pts),
                title_status=status,
                title_probability=probs[index],
                scenario_summary=f"{pts} pts · {leader_points - pts:.0f} pts behind leader.",
                required_results=_required_results(
                    float(pts), leader_points, ROUNDS_REMAINING, status
                ),
                is_champion=is_champ,
            )
        )
    return tuple(standings)


def get_2026_driver_standings() -> list[DriverStanding]:
    return list(_cached_driver_standings())


def get_2026_constructor_standings() -> list[ConstructorStanding]:
    ordered = sorted(_RAW_CONSTRUCTORS, key=lambda row: (-row[2], row[0]))
    points = [float(row[2]) for row in ordered]
    wins = [row[3] for row in ordered]
    statuses, probs = _compute_title_probabilities(
        points, wins, ROUNDS_REMAINING, 0, is_constructor=True
    )
    leader_pts = points[0]
    return [
        ConstructorStanding(
            position=index + 1,
            position_delta=0,
            team_name=name,
            team_logo_svg=logo,
            points=float(pts),
            wins=w,
            podiums=podiums,
            gap_to_leader=float(leader_pts - pts),
            title_status=statuses[index],
            title_probability=probs[index],
            is_champion=(statuses[index] == "clinched"),
        )
        for index, (name, logo, pts, w, podiums) in enumerate(ordered)
    ]


def get_championship_scenarios() -> dict[str, object]:
    standings = get_2026_driver_standings()
    contenders = [s for s in standings if s.title_probability > 0.5][:6]
    return {
        "season": 2026,
        "rounds_completed": ROUNDS_COMPLETED,
        "rounds_remaining": ROUNDS_REMAINING,
        "leader": standings[0].code,
        "method": "monte_carlo_weighted_pace",
        "scenarios": [
            {
                "driver": s.code,
                "probability": s.title_probability,
                "summary": s.scenario_summary,
            }
            for s in contenders
        ],
    }
