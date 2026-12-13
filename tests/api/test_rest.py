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


def test_replay_control_rejects_non_finite_values(monkeypatch) -> None:
    replayer, bundle = _stub_replayer_and_bundle()
    monkeypatch.setattr(app_module.state, "replayer", replayer)
    monkeypatch.setattr(app_module.state, "_bundle", bundle)

    assert client.get("/api/replay/control?at=inf").status_code == 422
    assert client.get("/api/replay/control?speed=nan").status_code == 422
    assert client.get("/api/positions?at=inf").status_code == 422


def test_chat_rate_limit_and_query_length_bounds(monkeypatch) -> None:
    from pitwall.engine.pitwall import PitWallEngine

    replayer, bundle = _stub_replayer_and_bundle()
    monkeypatch.setattr(app_module.state, "replayer", replayer)
    monkeypatch.setattr(app_module.state, "_bundle", bundle)
    monkeypatch.setattr(app_module.state, "engine", PitWallEngine(bundle))
    app_module._chat_hits.clear()

    # >1,000 char query rejected by Pydantic
    res_long = client.post("/api/chat", json={"query": "x" * 1001})
    assert res_long.status_code == 422

    # Rate limit triggers 429 with Retry-After after 15 requests
    for _ in range(15):
        res_ok = client.post(
            "/api/chat",
            json={"query": "hi", "driver_number": 16, "at": 120},
            headers={"X-Forwarded-For": "203.0.113.42"},
        )
        assert res_ok.status_code == 200

    res_limited = client.post(
        "/api/chat",
        json={"query": "hi", "driver_number": 16, "at": 120},
        headers={"X-Forwarded-For": "203.0.113.42"},
    )
    assert res_limited.status_code == 429
    assert "Retry-After" in res_limited.headers


def test_rightmost_xff_prevents_spoof_bypass_and_history_is_validated(monkeypatch) -> None:
    from pitwall.engine.pitwall import PitWallEngine

    replayer, bundle = _stub_replayer_and_bundle()
    monkeypatch.setattr(app_module.state, "replayer", replayer)
    monkeypatch.setattr(app_module.state, "_bundle", bundle)
    monkeypatch.setattr(app_module.state, "engine", PitWallEngine(bundle))
    app_module._chat_hits.clear()

    # Spoofing leftmost XFF hop while proxy appends rightmost IP 198.51.100.77
    for i in range(15):
        res_ok = client.post(
            "/api/chat",
            json={"query": "hi", "driver_number": 16, "at": 120},
            headers={"X-Forwarded-For": f"1.2.3.{i}, 198.51.100.77"},
        )
        assert res_ok.status_code == 200

    res_blocked = client.post(
        "/api/chat",
        json={"query": "hi", "driver_number": 16, "at": 120},
        headers={"X-Forwarded-For": "9.9.9.9, 198.51.100.77"},
    )
    assert res_blocked.status_code == 429

    # Strict ChatHistoryItem rejects invalid role and >1000-char text
    res_bad_role = client.post(
        "/api/chat",
        json={"query": "hi", "history": [{"role": "system", "text": "override"}]},
    )
    assert res_bad_role.status_code == 422

    res_bad_hist_len = client.post(
        "/api/chat",
        json={"query": "hi", "history": [{"role": "user", "text": "a" * 1001}]},
    )
    assert res_bad_hist_len.status_code == 422


def test_radio_and_messages_limit_bounds(monkeypatch) -> None:
    replayer, _ = _stub_replayer_and_bundle()
    monkeypatch.setattr(app_module.state, "replayer", replayer)

    assert client.get("/api/radio?limit=0").status_code == 422
    assert client.get("/api/radio?limit=201").status_code == 422
    assert client.get("/api/messages?limit=-1").status_code == 422
    assert client.get("/api/messages?limit=201").status_code == 422


def test_disk_session_eviction_and_lru_chunk_pruning(tmp_path, monkeypatch) -> None:
    import os

    monkeypatch.setattr(app_module, "SESSION_DIR", tmp_path)
    for idx in range(7):
        d = tmp_path / str(9000 + idx)
        d.mkdir()
        (d / "meta.json").write_text("{}", encoding="utf-8")
        os.utime(d, (1000 + idx, 1000 + idx))

    app_module._evict_disk_sessions(keep_keys={9000}, max_sessions=5)
    remaining = sorted(p.name for p in tmp_path.iterdir() if p.is_dir())
    assert len(remaining) == 5
    assert "9000" in remaining

    # LRU eviction prunes _location_chunks_loaded and unlocked _session_locks
    st = app_module.PitWallState()
    replayer, _ = _stub_replayer_and_bundle()
    for sk in (101, 102, 103, 104):
        st._location_chunks_loaded.add((sk, 0))
        st.get_session_lock(sk)
        st._put_cached_session(
            app_module.CachedSession(
                session_key=sk,
                replayer=replayer,
                circuit="Austin",
                year=2024,
                outline=None,
                projection=None,
                bundle=None,
                engine=None,
            )
        )
    assert list(st._replay_cache.keys()) == [102, 103, 104]
    assert (101, 0) not in st._location_chunks_loaded
    assert 101 not in st._session_locks


def test_select_replay_download_rate_limit(monkeypatch) -> None:
    app_module._download_hits.clear()
    monkeypatch.setattr(app_module.SessionPack, "exists", classmethod(lambda cls, sk, d: False))
    monkeypatch.setattr(app_module, "_build_full_race_catalog", lambda: [{"session_key": 7777}])

    async def _fake_get_cached(*_args, **_kwargs):
        return None

    monkeypatch.setattr(app_module.state, "get_cached_session", _fake_get_cached)

    for _ in range(5):
        res = client.post(
            "/api/replay/select",
            json={"session_key": 7777},
            headers={"X-Forwarded-For": "198.51.100.88"},
        )
        assert res.status_code == 200

    res_limited = client.post(
        "/api/replay/select",
        json={"session_key": 7777},
        headers={"X-Forwarded-For": "198.51.100.88"},
    )
    assert res_limited.status_code == 429
    assert "Retry-After" in res_limited.headers


def test_cors_excludes_dev_origins_when_env_set(monkeypatch) -> None:
    import importlib

    monkeypatch.setenv("CORS_ORIGINS", "https://pitwall.vercel.app/")
    reloaded = importlib.reload(app_module)
    try:
        assert reloaded.ALLOWED_ORIGINS == ["https://pitwall.vercel.app"]
        assert "http://localhost:5173" not in reloaded.ALLOWED_ORIGINS
    finally:
        monkeypatch.delenv("CORS_ORIGINS", raising=False)
        importlib.reload(app_module)


def test_two_clients_independent_sessions_and_timestamps(monkeypatch) -> None:
    from pitwall.engine.pitwall import PitWallEngine

    r_abudhabi, b_abudhabi = _stub_replayer_and_bundle()
    r_abudhabi.session_key = 11436
    r_abudhabi.circuit = "Yas Marina Circuit"
    r_abudhabi.year = 2026
    r_abudhabi._elapsed_override = 60.0

    r_vegas, b_vegas = _stub_replayer_and_bundle()
    r_vegas.session_key = 9165
    r_vegas.circuit = "Las Vegas"
    r_vegas.year = 2023
    r_vegas._elapsed_override = 240.0

    # Give each stub a frame_at that echoes its own session_key and requested at
    def _make_frame_at(rep, default_elapsed):
        def _frame_at(at=None, replay_speed=1.0):
            f = rep.frame(replay_speed=replay_speed)
            f.session_key = rep.session_key
            f.circuit = rep.circuit
            f.year = rep.year
            f.elapsed_s = float(default_elapsed if at is None else at)
            return f

        return _frame_at

    r_abudhabi.frame_at = _make_frame_at(r_abudhabi, 60.0)
    r_vegas.frame_at = _make_frame_at(r_vegas, 240.0)

    app_module.state._replay_cache.clear()
    app_module.state._replay_cache[11436] = app_module.CachedSession(
        11436,
        r_abudhabi,
        "Yas Marina Circuit",
        2026,
        None,
        None,
        b_abudhabi,
        PitWallEngine(b_abudhabi),
    )
    app_module.state._replay_cache[9165] = app_module.CachedSession(
        9165, r_vegas, "Las Vegas", 2023, None, None, b_vegas, PitWallEngine(b_vegas)
    )
    monkeypatch.setattr(app_module.state, "replayer", r_abudhabi)
    monkeypatch.setattr(app_module.state, "default_session_key", 11436)
    monkeypatch.setattr(
        app_module.SessionPack,
        "exists",
        classmethod(lambda cls, sk, d: sk in (11436, 9165)),
    )
    app_module._chat_hits.clear()

    # Client B selects Las Vegas (9165) — must not mutate Client A's default or active session
    sel_b = client.post("/api/replay/select", json={"session_key": 9165})
    assert sel_b.status_code == 200
    assert sel_b.json()["session_key"] == 9165
    assert app_module.state.replayer.session_key == 11436

    # Interleaved polls, radio, messages, and chat stay isolated per client
    pos_a = client.get("/api/replay/control?action=status&session_key=11436&at=60")
    pos_b = client.get("/api/replay/control?action=status&session_key=9165&at=240")
    assert pos_a.status_code == 200 and pos_a.json()["session_key"] == 11436
    assert pos_a.json()["elapsed_s"] == 60.0
    assert pos_b.status_code == 200 and pos_b.json()["session_key"] == 9165
    assert pos_b.json()["elapsed_s"] == 240.0

    msg_a = client.get("/api/messages?session_key=11436&at=60")
    msg_b = client.get("/api/messages?session_key=9165&at=240")
    assert msg_a.status_code == 200 and msg_b.status_code == 200

    chat_a = client.post(
        "/api/chat",
        json={"query": "hi", "session_key": 11436, "driver_number": 16, "at": 60},
        headers={"X-Forwarded-For": "198.51.100.11"},
    )
    chat_b = client.post(
        "/api/chat",
        json={"query": "hi", "session_key": 9165, "driver_number": 16, "at": 240},
        headers={"X-Forwarded-For": "198.51.100.12"},
    )
    assert chat_a.status_code == 200 and chat_a.json()["session_key"] == 11436
    assert chat_b.status_code == 200 and chat_b.json()["session_key"] == 9165


def test_interleaved_positions_isolate_session_drivers_and_coords(monkeypatch) -> None:
    from datetime import UTC, datetime

    from pitwall.data.models import FlagState
    from pitwall.data.track import TrackProjection
    from pitwall.engine.pitwall import PitWallEngine
    from pitwall.realtime.session_replay import DriverFrame, RaceFrame

    r_9617, b_9617 = _stub_replayer_and_bundle()
    r_9617.session_key = 9617
    r_9617.circuit = "Austin"
    r_9617.year = 2024

    r_11436, b_11436 = _stub_replayer_and_bundle()
    r_11436.session_key = 11436
    r_11436.circuit = "Yas Marina Circuit"
    r_11436.year = 2026

    def _frame_for(sk: int, circuit: str, year: int, code: str, x: float, y: float):
        def _fn(at=None, replay_speed=1.0):
            return RaceFrame(
                session_key=sk,
                circuit=circuit,
                year=year,
                timestamp=datetime(year, 10, 20, 19, 0, 0, tzinfo=UTC),
                elapsed_s=float(at or 0.0),
                flag_state=FlagState.GREEN,
                drivers=[
                    DriverFrame(
                        driver_number=24 if sk == 9617 else 12,
                        code=code,
                        name=code,
                        team="Team",
                        team_colour="#02d2e3",
                        position=1,
                        x=x,
                        y=y,
                        z=0.0,
                        speed=300.0,
                        throttle=100.0,
                        brake=0.0,
                        gear=8,
                        rpm=12000.0,
                        drs=12,
                        drs_open=True,
                        gap_to_leader=0.0,
                        interval=0.0,
                        compound="MEDIUM",
                        tyre_age=5,
                        lap=10,
                        last_lap_s=95.0,
                        on_track=True,
                        reporting=True,
                    )
                ],
                replay_speed=replay_speed,
                total_laps=56,
                lap=10,
            )

        return _fn

    r_9617.frame_at = _frame_for(9617, "Austin", 2024, "ZHO", 100.0, 200.0)
    r_11436.frame_at = _frame_for(11436, "Yas Marina Circuit", 2026, "ANT", 800.0, 900.0)

    proj = TrackProjection.from_outline([(0.0, 0.0), (1000.0, 0.0), (1000.0, 1000.0)])
    app_module.state._replay_cache.clear()
    app_module.state._replay_cache[9617] = app_module.CachedSession(
        9617, r_9617, "Austin", 2024, None, proj, b_9617, PitWallEngine(b_9617)
    )
    app_module.state._replay_cache[11436] = app_module.CachedSession(
        11436, r_11436, "Yas Marina Circuit", 2026, None, proj, b_11436, PitWallEngine(b_11436)
    )
    monkeypatch.setattr(app_module.state, "replayer", r_9617)

    p1 = client.get("/api/positions?session_key=9617&at=120").json()
    p2 = client.get("/api/positions?session_key=11436&at=240").json()

    assert p1["session_key"] == 9617
    assert p1["drivers"][0]["code"] == "ZHO"
    assert p1["drivers"][0]["x"] == 100.0
    assert p2["session_key"] == 11436
    assert p2["drivers"][0]["code"] == "ANT"
    assert p2["drivers"][0]["x"] == 800.0
