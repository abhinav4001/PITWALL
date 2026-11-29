"""Tests for automated race-week sync, track normalization, and /api/race-week endpoints."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from pitwall.api import app as app_module
from pitwall.data.race_week_sync import RaceWeekSyncService, normalize_track_points


def test_normalize_track_points_produces_1000_viewbox_and_3d() -> None:
    raw = [
        {"x": math.cos(i * 0.2) * 500.0, "y": math.sin(i * 0.2) * 300.0, "z": float(i % 5)}
        for i in range(32)
    ]
    result = normalize_track_points(raw)
    assert result is not None
    assert result["viewBox"] == "0 0 1000 1000"
    assert result["svg_path"].startswith("M ")
    assert result["svg_path"].endswith(" Z")
    assert len(result["points_3d"]) >= 12
    for pt in result["points_3d"]:
        assert 0.0 <= pt["x"] <= 1000.0
        assert 0.0 <= pt["y"] <= 1000.0
        assert 0.0 <= pt["z"] <= 60.0
    assert result["start_finish"]["x"] == result["points_3d"][0]["x"]
    assert result["start_finish"]["y"] == result["points_3d"][0]["y"]


def test_normalize_track_points_rejects_too_few_points() -> None:
    assert normalize_track_points([{"x": 1.0, "y": 2.0}] * 5) is None


class _FakeJolpica:
    def __init__(self, races: list[dict[str, Any]]) -> None:
        self._races = races

    async def get_season_schedule(self, season: int | str) -> list[dict[str, Any]]:
        return self._races if season == "current" else []

    async def aclose(self) -> None:
        return None


class _FakeOpenF1:
    def __init__(self, *, with_location: bool = True) -> None:
        self.location_calls = 0
        self.with_location = with_location

    async def get_sessions(
        self,
        *,
        year: int,
        circuit_short_name: str | None = None,
    ) -> list[dict[str, Any]]:
        if not self.with_location:
            return []
        return [
            {
                "session_key": 9901,
                "session_type": "Qualifying",
                "session_name": "Qualifying",
                "circuit_short_name": circuit_short_name or "Losail",
                "date_end": "2025-11-29T19:00:00+00:00",
            }
        ]

    async def get_drivers(self, session_key: int) -> list[dict[str, Any]]:
        return [{"driver_number": 1}]

    async def get_laps(
        self,
        session_key: int,
        *,
        driver_number: int | None = None,
    ) -> list[dict[str, Any]]:
        return [
            {
                "lap_number": 2,
                "date_start": "2025-11-29T18:10:00+00:00",
                "lap_duration": 80.5,
                "is_pit_out_lap": False,
            }
        ]

    async def get_location(
        self,
        session_key: int,
        *,
        driver_number: int | None = None,
        date_gt: str | None = None,
        date_lt: str | None = None,
    ) -> list[dict[str, Any]]:
        self.location_calls += 1
        assert date_gt is not None and date_lt is not None
        return [
            {"x": math.cos(i * 0.25) * 400.0, "y": math.sin(i * 0.25) * 250.0, "z": 10.0}
            for i in range(25)
        ]

    async def aclose(self) -> None:
        return None


def _sample_lusail_calendar() -> list[dict[str, Any]]:
    return [
        {
            "season": "2026",
            "round": "22",
            "raceName": "Las Vegas Grand Prix",
            "date": "2025-11-22",
            "time": "04:00:00Z",
            "Circuit": {
                "circuitId": "vegas",
                "circuitName": "Las Vegas Strip Street Circuit",
                "Location": {"locality": "Las Vegas", "country": "USA"},
            },
        },
        {
            "season": "2026",
            "round": "23",
            "raceName": "Qatar Grand Prix",
            "date": "2099-11-29",
            "time": "16:00:00Z",
            "FirstPractice": {"date": "2099-11-27", "time": "13:30:00Z"},
            "Qualifying": {"date": "2099-11-28", "time": "18:00:00Z"},
            "Circuit": {
                "circuitId": "losail",
                "circuitName": "Lusail International Circuit",
                "Location": {"locality": "Lusail", "country": "Qatar"},
            },
        },
    ]


@pytest.mark.asyncio
async def test_race_week_sync_caches_openf1_track_and_reuses_cache(tmp_path: Path) -> None:
    svc = RaceWeekSyncService(cache_dir=tmp_path)
    jolpica = _FakeJolpica(_sample_lusail_calendar())
    openf1 = _FakeOpenF1(with_location=True)

    payload = await svc.sync(jolpica, openf1)  # type: ignore[arg-type]
    assert payload["available"] is True
    assert payload["circuit_id"] == "losail"
    assert payload["latest_completed_round"] == 22
    assert payload["track"]["viewBox"] == "0 0 1000 1000"
    assert (tmp_path / "losail.json").exists()
    assert (tmp_path / "_race_week_current.json").exists()
    assert openf1.location_calls == 1

    # Second sync must reuse cached losail.json without calling OpenF1 /v1/location again.
    payload_2 = await svc.sync(jolpica, openf1)  # type: ignore[arg-type]
    assert payload_2["track"]["svg_path"] == payload["track"]["svg_path"]
    assert openf1.location_calls == 1


@pytest.mark.asyncio
async def test_race_week_sync_falls_back_to_canonical_lusail_when_openf1_empty(
    tmp_path: Path,
) -> None:
    svc = RaceWeekSyncService(cache_dir=tmp_path)
    jolpica = _FakeJolpica(_sample_lusail_calendar())
    openf1 = _FakeOpenF1(with_location=False)

    payload = await svc.sync(jolpica, openf1)  # type: ignore[arg-type]
    assert payload["available"] is True
    assert payload["circuit_id"] == "losail"
    assert payload["specs"]["lap_length_km"] == 5.419
    assert payload["specs"]["corners"] == 16
    assert payload["track"]["viewBox"] == "0 0 1000 1000"
    assert payload["track"]["svg_path"].startswith("M ")
    assert not (tmp_path / "losail.json").exists()
    assert (tmp_path / "_race_week_current.json").exists()


def test_race_week_api_endpoints(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    svc = RaceWeekSyncService(cache_dir=tmp_path)
    monkeypatch.setattr(app_module.state, "race_week_sync", svc)
    monkeypatch.setattr(app_module.state, "jolpica", _FakeJolpica(_sample_lusail_calendar()))
    monkeypatch.setattr(app_module.state, "client", _FakeOpenF1(with_location=False))

    with TestClient(app_module.app, raise_server_exceptions=True) as client:
        # Override after lifespan startup so our test fakes are active
        app_module.state.race_week_sync = svc
        app_module.state.jolpica = _FakeJolpica(_sample_lusail_calendar())  # type: ignore[assignment]
        app_module.state.client = _FakeOpenF1(with_location=False)  # type: ignore[assignment]

        post_res = client.post("/api/race-week/sync")
        assert post_res.status_code == 200
        body = post_res.json()
        assert body["available"] is True
        assert body["circuit_id"] == "losail"

        get_res = client.get("/api/race-week/current")
        assert get_res.status_code == 200
        assert get_res.json()["circuit_id"] == "losail"
