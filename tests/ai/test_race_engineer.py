"""Tests for the Phase 1 AI Race Engineer and configurable OpenF1 URL."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from pitwall.ai.race_engineer import build_world_state_snapshot, run_race_engineer_chat
from pitwall.config import get_settings
from pitwall.data.models import FlagState
from pitwall.data.openf1 import OpenF1Client
from pitwall.engine.calibration import CircuitCalibration
from pitwall.engine.pitwall import PitWallEngine


@dataclass
class _FakeDriver:
    driver_number: int
    code: str
    name: str = ""
    team: str = ""
    team_colour: str = "#ffffff"
    position: int | None = None
    speed: float | None = 280.0
    compound: str | None = "MEDIUM"
    tyre_age: int | None = 12
    gap_to_leader: float | None = 0.0
    interval: float | None = 0.0
    lap: int | None = 15
    last_lap_s: float | None = 98.5
    best_lap_s: float | None = 97.8
    on_track: bool = True


@dataclass
class _FakeFrame:
    session_key: int = 9999
    circuit: str = "Austin"
    year: int = 2024
    flag_state: FlagState = FlagState.GREEN
    lap: int | None = 15
    total_laps: int | None = 56
    drivers: list[_FakeDriver] = field(default_factory=list)


class _FakeReplayer:
    session_key = 9999
    total_laps = 56
    meta = {"session_name": "Race"}
    clock = None

    def __init__(self, frame: _FakeFrame) -> None:
        self._frame = frame

    def seek(self, _at: float) -> None:
        pass

    def frame(self, replay_speed: float = 1.0) -> _FakeFrame:  # noqa: ARG002
        return self._frame

    def weather_summary(self) -> dict[str, Any]:
        return {"available": True, "air_temp_c": 26.0, "track_temp_c": 38.0, "condition": "clear"}

    def stint_for(self, _driver_number: int, _lap: int | None) -> dict[str, Any]:
        return {"stint_number": 1, "lap_start": 1, "compound": "MEDIUM"}

    def recent_messages(self, *_args: Any, **_kwargs: Any) -> list[dict[str, Any]]:
        return [{"date": "2024-10-20T19:10:00Z", "message": "GREEN LIGHT - PIT EXIT OPEN"}]

    def elapsed_race_time(self, _driver_number: int, _at_lap: int) -> float:
        return 1480.0

    def driver_pace(self, _driver_number: int, _at_lap: int | None = None) -> float:
        return 98.5

    def lap_times(self, _driver_number: int, *, exclude_pit_out: bool = True) -> dict[int, float]:  # noqa: ARG002
        return {12: 98.6, 13: 98.5, 14: 98.4, 15: 98.5}


class _FakeState:
    def __init__(self) -> None:
        self.lock = asyncio.Lock()
        self.replay_speed = 1.0
        self.circuit = "Austin"
        self.year = 2024
        self.live_mode = False
        self._bundle = CircuitCalibration(
            circuit="Austin",
            year=2024,
            pit_loss_s=21.0,
            base_pace_s=98.5,
            fuel_burn_rate_kg_per_lap=1.5,
            fuel_effect_s_per_kg=0.05,
            sc_probability=0.0,
            tyre_cliff_soft=18.0,
            tyre_cliff_medium=28.0,
            tyre_cliff_hard=40.0,
            degradation={"MEDIUM": [0.03, 0.0, 999.0], "HARD": [0.025, 0.0, 999.0]},
            compound_offset={"MEDIUM": 0.0, "HARD": 0.3},
            compound_offset_agreement=0.9,
            compound_offset_samples=10,
            degradation_max_age=30,
            source="unit test",
        )
        self.engine = PitWallEngine(self._bundle, n_sims=200)
        self._frame = _FakeFrame(
            drivers=[
                _FakeDriver(driver_number=1, code="VER", position=1, gap_to_leader=0.0),
                _FakeDriver(
                    driver_number=16, code="LEC", position=2, gap_to_leader=1.8, interval=1.8
                ),
            ]
        )
        self.replayer = _FakeReplayer(self._frame)

    @staticmethod
    def _rival_for(frame: _FakeFrame, driver: _FakeDriver) -> _FakeDriver | None:
        return next((d for d in frame.drivers if d.driver_number != driver.driver_number), None)


def _clear_settings_cache() -> None:
    get_settings.cache_clear()


@pytest.fixture(autouse=True)
def _reset_settings(monkeypatch: pytest.MonkeyPatch) -> Any:
    _clear_settings_cache()
    yield
    _clear_settings_cache()


def test_snapshot_without_session_explicitly_states_no_session() -> None:
    class _EmptyState:
        replayer = None

    assert build_world_state_snapshot(_EmptyState()) == "No active session loaded."


def test_snapshot_translates_marshal_sectors_and_formats_tyres_and_names() -> None:
    state = _FakeState()
    state._frame.drivers[0].name = "Max Verstappen"
    state._frame.drivers[0].compound = "SOFT"
    state._frame.drivers[0].tyre_age = 0
    state._frame.drivers[1].name = "Charles Leclerc"
    state._frame.drivers[1].compound = "MEDIUM"
    state._frame.drivers[1].tyre_age = 3
    state.replayer.recent_messages = lambda *_args, **_kwargs: [
        {"date": "2024-10-20T19:10:00Z", "message": "OVERTAKE ENABLED"},
        {"date": "2024-10-20T19:11:00Z", "message": "DOUBLE YELLOW IN TRACK SECTOR 15"},
    ]

    snap = build_world_state_snapshot(state, state._frame)
    assert "Verstappen (#1)" in snap
    assert "fresh Softs" in snap
    assert "Leclerc (#16)" in snap
    assert "3-lap-old Mediums" in snap
    assert "OVERTAKE ENABLED" not in snap
    assert "SECTOR 15" not in snap
    assert "Double yellow flags in a trackside marshal zone" in snap


def test_openf1_base_url_overrides_client_url(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("OPENF1_BASE_URL", "http://127.0.0.1:8001/v1/")
    _clear_settings_cache()

    client = OpenF1Client(cache_dir=tmp_path)
    assert client.base_url == "http://127.0.0.1:8001/v1"


@pytest.mark.asyncio
async def test_no_gemini_key_uses_deterministic_fallback_without_network(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("PITWALL_GEMINI_API_KEY", "")
    _clear_settings_cache()

    def _boom(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("httpx must not be called when GEMINI_API_KEY is unset")

    monkeypatch.setattr(httpx.AsyncClient, "post", _boom)

    req = type("Req", (), {"query": "should we pit now?", "driver_number": 16, "at": None})()
    result = await run_race_engineer_chat(req, _FakeState())
    assert result is None


@pytest.mark.asyncio
async def test_gemini_function_call_executes_local_tool_and_returns_grounded_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    _clear_settings_cache()

    captured_payloads: list[dict[str, Any]] = []
    call_count = 0

    async def _mock_post(
        _self: httpx.AsyncClient,
        url: str,
        *,
        headers: dict[str, str] | None = None,
        json: dict[str, Any] | None = None,
    ) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        assert headers and headers["x-goog-api-key"] == "test-gemini-key"
        assert json is not None
        captured_payloads.append(json)

        if call_count == 1:
            body = {
                "candidates": [
                    {
                        "content": {
                            "role": "model",
                            "parts": [
                                {
                                    "functionCall": {
                                        "name": "simulate_pit_stop",
                                        "args": {
                                            "driver": "LEC",
                                            "compound": "HARD",
                                            "pit_lap": 15,
                                        },
                                    }
                                }
                            ],
                        }
                    }
                ]
            }
        else:
            body = {
                "candidates": [
                    {
                        "content": {
                            "role": "model",
                            "parts": [
                                {
                                    "text": (
                                        "Box LEC for Hards on lap 15; pit loss is 21.0s "
                                        "with grounded strategy numbers."
                                    )
                                }
                            ],
                        }
                    }
                ]
            }
        return httpx.Response(200, json=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx.AsyncClient, "post", _mock_post)

    req = type(
        "Req",
        (),
        {
            "query": "Should LEC box for hards now?",
            "driver_number": 16,
            "at": None,
            "history": [{"role": "user", "text": "How are tyres?"}],
        },
    )()
    result = await run_race_engineer_chat(req, _FakeState())
    assert result is not None
    assert result["available"] is True
    assert result["source"] == "gemini_race_engineer"
    assert result["tools_used"] == ["simulate_pit_stop"]
    assert "21.0s" in result["message"]
    assert call_count == 2

    # Second call must include the tool functionResponse from simulate_pit_stop
    second_contents = captured_payloads[1]["contents"]
    tool_turn = second_contents[-1]
    assert tool_turn["role"] == "user"
    fn_resp = tool_turn["parts"][0]["functionResponse"]
    assert fn_resp["name"] == "simulate_pit_stop"
    res_payload = fn_resp["response"]["result"]
    assert res_payload["available"] is True
    assert res_payload["driver"] == "LEC"
    assert res_payload["compound"] == "HARD"
    assert "expected_total_s" not in res_payload
    assert res_payload["new_stint_window"] == "Laps 16-56"
    assert "time_delta_summary" in res_payload


def test_chat_endpoint_falls_back_cleanly_on_gemini_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    _clear_settings_cache()

    async def _timeout_post(*_args: Any, **_kwargs: Any) -> Any:
        raise httpx.ReadTimeout("simulated timeout")

    monkeypatch.setattr(httpx.AsyncClient, "post", _timeout_post)

    from pitwall.api import app as app_module

    client = TestClient(app_module.app)
    res = client.post("/api/chat", json={"query": "should he pit now?"})
    assert res.status_code == 200
    data = res.json()
    assert "available" in data
