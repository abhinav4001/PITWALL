"""Tests for the Jolpica-F1 client (mock transport, no live network)."""

import httpx
import pytest

from pitwall.data.jolpica import MAX_LIMIT, JolpicaClient


class _Recorder:
    def __init__(self, responses: list[httpx.Response]) -> None:
        self.responses = list(responses)
        self.requests: list[httpx.Request] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.responses:
            return self.responses.pop(0)
        return httpx.Response(200, json={"MRData": {}})


def _client(recorder: _Recorder, tmp_path, **kwargs) -> JolpicaClient:
    client = JolpicaClient(
        cache_dir=tmp_path,
        max_per_second=0,
        max_per_hour=0,
        **kwargs,
    )
    client._client = httpx.AsyncClient(
        transport=httpx.MockTransport(recorder.handler),
        headers={"User-Agent": "PitWall/2.0"},
        timeout=5.0,
    )
    return client


@pytest.mark.asyncio
async def test_jolpica_sets_user_agent_and_paginates(tmp_path) -> None:
    page1 = {
        "MRData": {
            "limit": "2",
            "offset": "0",
            "total": "3",
            "RaceTable": {"Races": [{"round": "1"}, {"round": "2"}]},
        }
    }
    page2 = {
        "MRData": {
            "limit": "2",
            "offset": "2",
            "total": "3",
            "RaceTable": {"Races": [{"round": "3"}]},
        }
    }
    recorder = _Recorder([httpx.Response(200, json=page1), httpx.Response(200, json=page2)])
    async with _client(recorder, tmp_path) as client:
        races = await client._paginated(
            "2026.json",
            lambda mr: (mr.get("RaceTable") or {}).get("Races", []),
            limit=2,
        )

    assert [r["round"] for r in races] == ["1", "2", "3"]
    assert len(recorder.requests) == 2
    assert recorder.requests[0].headers["User-Agent"].startswith("PitWall/")
    assert recorder.requests[0].url.params["limit"] == "2"
    assert recorder.requests[0].url.params["offset"] == "0"
    assert recorder.requests[1].url.params["offset"] == "2"


@pytest.mark.asyncio
async def test_jolpica_clamps_limit_to_100(tmp_path) -> None:
    recorder = _Recorder(
        [
            httpx.Response(
                200,
                json={"MRData": {"total": "1", "RaceTable": {"Races": [{"round": "1"}]}}},
            )
        ]
    )
    async with _client(recorder, tmp_path) as client:
        await client._paginated(
            "2026.json",
            lambda mr: (mr.get("RaceTable") or {}).get("Races", []),
            limit=500,
        )

    assert recorder.requests[0].url.params["limit"] == str(MAX_LIMIT)


@pytest.mark.asyncio
async def test_jolpica_caches_standings_on_disk_and_memory(tmp_path) -> None:
    payload = {
        "MRData": {
            "total": "1",
            "StandingsTable": {
                "StandingsLists": [
                    {
                        "season": "2026",
                        "round": "17",
                        "DriverStandings": [{"position": "1", "points": "392"}],
                    }
                ]
            },
        }
    }
    recorder = _Recorder([httpx.Response(200, json=payload)])
    async with _client(recorder, tmp_path) as client:
        first = await client.get_driver_standings(2026)
        second = await client.get_driver_standings(2026)

    assert first["season"] == "2026"
    assert first["round"] == 17
    assert second == first
    assert len(recorder.requests) == 1


@pytest.mark.asyncio
async def test_jolpica_qualifying_and_sprint_results(tmp_path) -> None:
    quali_payload = {
        "MRData": {
            "total": "1",
            "RaceTable": {
                "Races": [
                    {
                        "round": "1",
                        "QualifyingResults": [
                            {
                                "position": "1",
                                "number": "1",
                                "Driver": {
                                    "code": "VER",
                                    "givenName": "Max",
                                    "familyName": "Verstappen",
                                },
                                "Constructor": {"name": "Red Bull"},
                                "Q1": "1:28.100",
                                "Q2": "1:27.500",
                                "Q3": "1:27.100",
                            }
                        ],
                    }
                ]
            },
        }
    }
    sprint_empty = {"MRData": {"total": "0", "RaceTable": {"Races": []}}}
    recorder = _Recorder(
        [httpx.Response(200, json=quali_payload), httpx.Response(200, json=sprint_empty)]
    )
    async with _client(recorder, tmp_path) as client:
        quali = await client.get_qualifying_results(2026, 1)
        sprint = await client.get_sprint_results(2026, 1)

    assert len(quali) == 1
    assert quali[0]["QualifyingResults"][0]["Q3"] == "1:27.100"
    assert sprint == []
