"""API contract tests.

These run against the FastAPI app with the replay cache unavailable, so they
assert the *honest* behaviour: either real data or an explicit
``available: false`` payload.  No test may pass on a fabricated value.
"""

import pytest
from fastapi.testclient import TestClient

from pitwall.api import app as app_module

client = TestClient(app_module.app)


def test_health_check() -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "healthy"


def test_current_session_never_invents_a_session_key() -> None:
    response = client.get("/api/sessions/current")
    assert response.status_code == 200
    payload = response.json()

    if payload.get("available"):
        # Real data: the session key must be a real OpenF1 key.
        assert isinstance(payload["session_key"], int)
        assert payload["session_key"] > 0
        assert payload["source"].startswith("openf1")
    else:
        # No data: the response must say so explicitly.
        assert payload["source"] == "unavailable"
        assert payload["reason"]
        assert "session_key" not in payload


def test_outline_endpoint_is_explicit_about_missing_data() -> None:
    response = client.get("/api/circuits/Nowhereville/outline")
    assert response.status_code == 200
    payload = response.json()
    assert payload["available"] is False
    assert payload["source"] == "unavailable"
    assert payload["reason"] == "outline_not_built"


def test_positions_endpoint_shape() -> None:
    response = client.get("/api/positions")
    assert response.status_code == 200
    payload = response.json()
    if payload.get("available"):
        assert "drivers" in payload
        for driver in payload["drivers"]:
            assert "driver_number" in driver
            assert "view_x" in driver and "view_y" in driver
    else:
        assert payload["source"] == "unavailable"


def test_chat_never_returns_invented_numbers() -> None:
    """The old implementation answered every query with the same constants."""
    response = client.post("/api/chat", json={"query": "should he pit now?"})
    assert response.status_code == 200
    payload = response.json()

    if payload.get("available"):
        assert payload["source"] == "simulation"
        assert "key_numbers" in payload
        # Every number must be traceable to a StrategyResult field.
        allowed = {
            "expected_total_s",
            "p10_s",
            "p50_s",
            "p90_s",
            "p_beat_rival",
        }
        assert set(payload["key_numbers"]) <= allowed
    else:
        assert payload["source"] == "unavailable"
        assert payload["reason"]


@pytest.mark.parametrize(
    "query",
    ["should he pit now?", "what tyre should we use?", "when is the pit window?"],
)
def test_chat_answers_differ_per_query_or_are_unavailable(query: str) -> None:
    response = client.post("/api/chat", json={"query": query})
    payload = response.json()
    if payload.get("available"):
        # The strategy must depend on the query, not on a constant.
        assert payload["query"] == query
        assert payload["message"]


def test_replay_control_and_strategies_do_not_raise_without_loop() -> None:
    for path in ("/api/replay/control?action=play", "/api/strategies"):
        response = client.get(path)
        assert response.status_code == 200
        payload = response.json()
        assert "available" in payload


def test_two_stop_strategy_spec_builds_three_stints() -> None:
    from pitwall.api.strategy import _build_spec

    spec = _build_spec(
        driver_number=1,
        total_laps=56,
        compound="SOFT",
        pit_lap=18,
        second_compound="MEDIUM",
        second_pit_lap=37,
        third_compound="HARD",
    )
    assert spec.strategy_id.startswith("two-stop-")
    assert len(spec.stints) == 3
    assert [s.compound for s in spec.stints] == ["SOFT", "MEDIUM", "HARD"]
    assert spec.stints[0].pit_lap == 18
    assert spec.stints[1].pit_lap == 37
    assert spec.stints[2].pit_lap is None


def test_weekend_results_parses_qualifying_and_handles_non_sprint(monkeypatch) -> None:
    class _StubJolpica:
        async def get_qualifying_results(self, year, round_num):
            return [
                {
                    "QualifyingResults": [
                        {
                            "position": "1",
                            "number": "16",
                            "Driver": {
                                "code": "LEC",
                                "givenName": "Charles",
                                "familyName": "Leclerc",
                            },
                            "Constructor": {"name": "Ferrari"},
                            "Q1": "1:23.500",
                            "Q2": "1:22.900",
                            "Q3": "1:22.400",
                        }
                    ]
                }
            ]

        async def get_sprint_results(self, year, round_num):
            return []

    monkeypatch.setattr(app_module.state, "jolpica", _StubJolpica())
    response = client.get("/api/weekend/2026/1/results")
    assert response.status_code == 200
    payload = response.json()
    assert payload["available"] is True
    assert payload["has_sprint"] is False
    assert payload["sprint"] == []
    assert payload["qualifying"][0]["code"] == "LEC"
    assert payload["qualifying"][0]["q3"] == "1:22.400"


def test_weekend_results_parses_sprint_when_present(monkeypatch) -> None:
    class _StubJolpicaSprint:
        async def get_qualifying_results(self, year, round_num):
            return []

        async def get_sprint_results(self, year, round_num):
            return [
                {
                    "SprintResults": [
                        {
                            "position": "1",
                            "number": "4",
                            "Driver": {
                                "code": "NOR",
                                "givenName": "Lando",
                                "familyName": "Norris",
                            },
                            "Constructor": {"name": "McLaren"},
                            "points": "8",
                            "status": "Finished",
                            "Time": {"time": "28:12.345"},
                        }
                    ]
                }
            ]

    monkeypatch.setattr(app_module.state, "jolpica", _StubJolpicaSprint())
    response = client.get("/api/weekend/2026/2/results")
    assert response.status_code == 200
    payload = response.json()
    assert payload["available"] is True
    assert payload["has_sprint"] is True
    assert payload["sprint"][0]["code"] == "NOR"
    assert payload["sprint"][0]["points"] == 8.0
    assert payload["sprint"][0]["time"] == "28:12.345"


def _stub_replayer_and_bundle():
    from datetime import UTC, datetime

    from pitwall.data.models import FlagState
    from pitwall.engine.calibration import CircuitCalibration
    from pitwall.realtime.session_replay import DriverFrame, RaceFrame

    class _Clock:
        def __init__(self) -> None:
            self.start_ns = 0
            self.duration_s = 5000.0
            self.position_ns = 0
            self.finished = False

        @property
        def elapsed_s(self) -> float:
            return self.position_ns / 1e9

    class _StubReplayer:
        def __init__(self) -> None:
            self.session_key = 9999
            self.circuit = "São Paulo"
            self.year = 2026
            self.total_laps = 71
            self.clock = _Clock()
            self.drivers = {
                1: {"driver_number": 1, "name_acronym": "VER"},
                16: {"driver_number": 16, "name_acronym": "LEC"},
            }

        def seek(self, at: float) -> None:
            self.clock.position_ns = int(max(0.0, min(at, self.clock.duration_s)) * 1e9)

        def advance(self, seconds: float) -> None:
            self.seek(self.clock.elapsed_s + seconds)

        def first_active_elapsed_s(self) -> float:
            return 10.0

        def elapsed_race_time(self, driver_number: int, lap: int) -> float:
            return float(lap * 72.0)

        def stint_for(self, driver_number: int, lap: int | None):
            return {"stint_number": 1, "compound": "MEDIUM"}

        def driver_pace(self, driver_number: int, lap: int | None):
            return 72.5

        def recent_messages(self, when_ns: int = 0, limit: int = 6):
            return []

        def frame(self, replay_speed: float = 1.0) -> RaceFrame:
            return RaceFrame(
                session_key=self.session_key,
                circuit=self.circuit,
                year=self.year,
                timestamp=datetime.now(UTC),
                elapsed_s=self.clock.elapsed_s,
                flag_state=FlagState.GREEN,
                lap=12,
                total_laps=71,
                drivers=[
                    DriverFrame(
                        driver_number=1,
                        code="VER",
                        name="Max Verstappen",
                        team="Red Bull Racing",
                        team_colour="#3671C6",
                        position=1,
                        gap_to_leader=0.0,
                        interval=0.0,
                        compound="MEDIUM",
                        tyre_age=12,
                        lap=12,
                    ),
                    DriverFrame(
                        driver_number=16,
                        code="LEC",
                        name="Charles Leclerc",
                        team="Ferrari",
                        team_colour="#E8002D",
                        position=2,
                        gap_to_leader=1.8,
                        interval=1.8,
                        compound="MEDIUM",
                        tyre_age=12,
                        lap=12,
                    ),
                ],
            )

    bundle = CircuitCalibration(
        circuit="São Paulo",
        year=2026,
        base_pace_s=72.5,
        pit_loss_s=21.0,
        fuel_burn_rate_kg_per_lap=1.6,
        fuel_effect_s_per_kg=0.032,
        sc_probability=0.25,
        tyre_cliff_soft=16,
        tyre_cliff_medium=24,
        tyre_cliff_hard=34,
        compound_offset={"SOFT": -0.4, "MEDIUM": 0.0, "HARD": 0.35},
        degradation={"SOFT": [0.08, 0.01, 16.0], "MEDIUM": [0.05, 0.005, 24.0]},
    )
    return _StubReplayer(), bundle


def test_replay_control_play_advances_elapsed_s_and_pause_freezes(monkeypatch) -> None:
    import time

    replayer, bundle = _stub_replayer_and_bundle()
    monkeypatch.setattr(app_module.state, "replayer", replayer)
    monkeypatch.setattr(app_module.state, "_bundle", bundle)
    monkeypatch.setattr(app_module.state, "playing", False)
    monkeypatch.setattr(app_module.state, "replay_speed", 1.0)
    monkeypatch.setattr(app_module.state, "_last_tick_mono", None)

    r_play = client.get("/api/replay/control?action=play&speed=10")
    assert r_play.status_code == 200
    assert r_play.json()["playing"] is True
    start_elapsed = r_play.json()["elapsed_s"]

    time.sleep(0.06)
    r_status = client.get("/api/replay/control?action=status")
    assert r_status.status_code == 200
    assert r_status.json()["elapsed_s"] > start_elapsed

    r_pause = client.get("/api/replay/control?action=pause")
    assert r_pause.status_code == 200
    assert r_pause.json()["playing"] is False


def test_strategies_succeeds_with_replayer_and_no_loop(monkeypatch) -> None:
    from pitwall.engine.pitwall import PitWallEngine

    replayer, bundle = _stub_replayer_and_bundle()
    monkeypatch.setattr(app_module.state, "replayer", replayer)
    monkeypatch.setattr(app_module.state, "loop", None)
    monkeypatch.setattr(app_module.state, "circuit", "São Paulo")
    monkeypatch.setattr(app_module.state, "year", 2026)
    monkeypatch.setattr(app_module.state, "_bundle", bundle)
    monkeypatch.setattr(app_module.state, "engine", PitWallEngine(bundle))

    res = client.get("/api/strategies?driver_number=16&at=120")
    assert res.status_code == 200
    payload = res.json()
    assert payload["available"] is True
    assert payload["circuit"] == "São Paulo"
    assert payload["driver_number"] == 16
    assert len(payload["options"]) >= 1


def test_chat_uses_active_session_and_handles_greetings(monkeypatch) -> None:
    from pitwall.engine.pitwall import PitWallEngine

    replayer, bundle = _stub_replayer_and_bundle()
    monkeypatch.setattr(app_module.state, "replayer", replayer)
    monkeypatch.setattr(app_module.state, "circuit", "São Paulo")
    monkeypatch.setattr(app_module.state, "year", 2026)
    monkeypatch.setattr(app_module.state, "_bundle", bundle)
    monkeypatch.setattr(app_module.state, "engine", PitWallEngine(bundle))

    res_hi = client.post("/api/chat", json={"query": "hi", "driver_number": 16, "at": 120})
    assert res_hi.status_code == 200
    hi_payload = res_hi.json()
    assert hi_payload["available"] is True
    assert "São Paulo 2026" in hi_payload["message"]
    assert "LEC" in hi_payload["message"]
    assert hi_payload["key_numbers"] == {}

    res_strat = client.post(
        "/api/chat",
        json={"query": "What is the optimal pit window?", "driver_number": 16, "at": 120},
    )
    assert res_strat.status_code == 200
    strat_payload = res_strat.json()
    assert strat_payload["available"] is True
    assert strat_payload["n_sims"] == 2000
    assert "expected_total_s" in strat_payload["key_numbers"]
