"""Tests for the dynamic championship contender and title probability engine."""

import pytest

from pitwall.engine.championship import (
    _compute_title_probabilities,
    compute_championship_hub,
)


def test_clinched_title_when_lead_exceeds_max_remaining() -> None:
    # 1 race remaining (25 max pts), P1 leads P2 by 30 pts -> clinched
    statuses, probs = _compute_title_probabilities(
        [300.0, 270.0, 200.0],
        [8, 4, 1],
        remaining_races=1,
        remaining_sprints=0,
    )
    assert statuses == ["clinched", "eliminated", "eliminated"]
    assert probs == [100.0, 0.0, 0.0]


def test_sprint_weekend_keeps_contender_alive() -> None:
    # 1 race + 1 sprint remaining = 33 max pts; 6-pt gap with 3 drivers allows P2 to overtake P1.
    statuses, probs = _compute_title_probabilities(
        [300.0, 294.0, 200.0],
        [8, 6, 1],
        remaining_races=1,
        remaining_sprints=1,
    )
    assert statuses == ["in_contention", "in_contention", "eliminated"]
    assert probs[0] > probs[1] > 0.0
    assert probs[2] == 0.0
    assert abs(sum(probs) - 100.0) <= 0.2


def test_constructor_max_points_accounts_for_two_cars() -> None:
    # 1 race remaining = 43 max constructor pts; 40-pt gap is in contention
    statuses, probs = _compute_title_probabilities(
        [600.0, 560.0, 400.0],
        [10, 6, 2],
        remaining_races=1,
        remaining_sprints=0,
        is_constructor=True,
    )
    assert statuses == ["in_contention", "in_contention", "eliminated"]
    assert probs[2] == 0.0


class _MockJolpica:
    async def get_driver_standings(self, year="current", *, round_num=None, ttl=300.0):
        if round_num == 21:
            return {
                "season": "2026",
                "round": 21,
                "standings": [
                    {"position": "1", "Driver": {"code": "ANT"}},
                    {"position": "2", "Driver": {"code": "HAM"}},
                    {"position": "3", "Driver": {"code": "VER"}},
                ],
            }
        return {
            "season": "2026",
            "round": 22,
            "standings": [
                {
                    "position": "1",
                    "points": "402",
                    "wins": "9",
                    "Driver": {
                        "code": "ANT",
                        "permanentNumber": "12",
                        "givenName": "Kimi",
                        "familyName": "Antonelli",
                    },
                    "Constructors": [{"name": "Mercedes"}],
                },
                {
                    "position": "2",
                    "points": "304",
                    "wins": "4",
                    "Driver": {
                        "code": "VER",
                        "permanentNumber": "3",
                        "givenName": "Max",
                        "familyName": "Verstappen",
                    },
                    "Constructors": [{"name": "Red Bull"}],
                },
                {
                    "position": "3",
                    "points": "267",
                    "wins": "1",
                    "Driver": {
                        "code": "HAM",
                        "permanentNumber": "44",
                        "givenName": "Lewis",
                        "familyName": "Hamilton",
                    },
                    "Constructors": [{"name": "Ferrari"}],
                },
            ],
        }

    async def get_constructor_standings(self, year="current", *, round_num=None, ttl=300.0):
        return {
            "season": "2026",
            "round": 22,
            "standings": [
                {
                    "position": "1",
                    "points": "666",
                    "wins": "12",
                    "Constructor": {"constructorId": "mercedes", "name": "Mercedes"},
                },
                {
                    "position": "2",
                    "points": "517",
                    "wins": "2",
                    "Constructor": {"constructorId": "ferrari", "name": "Ferrari"},
                },
            ],
        }

    async def get_season_schedule(self, year="current"):
        return [{"round": str(i)} for i in range(1, 24)]


@pytest.mark.asyncio
async def test_compute_championship_hub_with_mock_jolpica() -> None:
    hub = await compute_championship_hub(_MockJolpica())  # type: ignore[arg-type]
    assert hub["available"] is True
    assert hub["rounds_completed"] == 22
    assert hub["rounds_remaining"] == 1
    assert hub["max_driver_points_remaining"] == 25
    assert hub["max_constructor_points_remaining"] == 43

    d1, d2, d3 = hub["drivers"]
    assert d1["is_champion"] is True
    assert d1["title_status"] == "clinched"
    assert d1["title_probability"] == 100.0
    assert d2["position_delta"] == 1  # VER rose from P3 to P2
    assert d3["position_delta"] == -1  # HAM dropped from P2 to P3
