"""Tests for completed GP Session Replay & Car Telemetry endpoints."""

from fastapi import FastAPI
from fastapi.testclient import TestClient

from pitwall.api.telemetry import router, set_client_provider


class _FakeClient:
    async def get_sessions(self, *, year=None, session_key=None, ttl=None, include_cancelled=False):
        if session_key == 9617:
            return [
                {
                    "session_key": 9617,
                    "session_name": "Race",
                    "session_type": "Race",
                    "circuit_short_name": "Austin",
                    "year": 2024,
                }
            ]
        return [
            {
                "session_key": 100,
                "meeting_key": 10,
                "meeting_name": "United States Grand Prix",
                "circuit_short_name": "Austin",
                "country_name": "United States",
                "location": "Austin",
                "year": 2024,
                "session_name": "Race",
                "session_type": "Race",
                "date_start": "2024-10-20T19:00:00+00:00",
                "date_end": "2024-10-20T21:00:00+00:00",
                "is_cancelled": False,
            },
            {
                "session_key": 101,
                "meeting_key": 11,
                "meeting_name": "Cancelled GP",
                "circuit_short_name": "Nowhere",
                "year": 2024,
                "session_name": "Race",
                "session_type": "Race",
                "date_start": "2024-11-01T19:00:00+00:00",
                "date_end": "2024-11-01T21:00:00+00:00",
                "is_cancelled": True,
            },
        ]

    async def get_drivers(self, session_key):
        return [
            {
                "driver_number": 16,
                "name_acronym": "LEC",
                "full_name": "Charles Leclerc",
                "team_name": "Ferrari",
                "team_colour": "E8002D",
            },
            {
                "driver_number": 1,
                "name_acronym": "VER",
                "full_name": "Max Verstappen",
                "team_name": "Red Bull Racing",
                "team_colour": "3671C6",
            },
        ]

    async def get_laps(self, session_key):
        return [
            {
                "driver_number": 16,
                "lap_number": 1,
                "date_start": "2024-10-20T19:05:00+00:00",
                "lap_duration": 96.5,
                "duration_sector_1": 26.1,
                "duration_sector_2": 38.2,
                "duration_sector_3": 32.2,
            },
            {
                "driver_number": 1,
                "lap_number": 1,
                "date_start": "2024-10-20T19:05:00+00:00",
                "lap_duration": 97.2,
                "duration_sector_1": 26.4,
                "duration_sector_2": 38.5,
                "duration_sector_3": 32.3,
            },
        ]

    async def get_position(self, session_key):
        return [
            {"driver_number": 16, "position": 1},
            {"driver_number": 1, "position": 2},
        ]

    async def get_intervals(self, session_key):
        return [
            {"driver_number": 16, "gap_to_leader": 0.0, "interval": 0.0},
            {"driver_number": 1, "gap_to_leader": 0.7, "interval": 0.7},
        ]

    async def get_weather(self, *, session_key=None, meeting_key=None):
        return [
            {
                "air_temperature": 28.5,
                "track_temperature": 42.0,
                "humidity": 40,
                "wind_speed": 2.1,
                "rainfall": 0,
            }
        ]

    async def get_car_data(self, session_key, *, driver_number=None, date_gt=None, date_lt=None):
        assert driver_number is not None
        assert date_gt is not None and date_lt is not None
        # Simulate 2026+ Active Aero session where drs is None
        drs_val = None if session_key >= 11000 else 12
        return [
            {
                "date": "2024-10-20T19:05:01+00:00",
                "speed": 295,
                "throttle": 100,
                "brake": 0,
                "n_gear": 7,
                "rpm": 11500,
                "drs": drs_val,
            }
        ]

    async def get_stints(self, session_key):
        return [
            {
                "driver_number": 16,
                "stint_number": 1,
                "compound": "MEDIUM",
                "lap_start": 1,
                "lap_end": 26,
                "tyre_age_at_start": 0,
            },
            {
                "driver_number": 16,
                "stint_number": 2,
                "compound": "HARD",
                "lap_start": 27,
                "lap_end": 56,
                "tyre_age_at_start": 2,
            },
        ]

    async def get_pit(self, session_key):
        return [
            {"driver_number": 16, "lap_number": 26, "lane_duration": 23.4, "stop_duration": 2.4}
        ]

    async def get_team_radio(self, session_key):
        return [
            {
                "driver_number": 16,
                "date": "2024-10-20T19:10:00+00:00",
                "recording_url": "https://example.com/lec.mp3",
            }
        ]

    async def get_race_control(self, session_key):
        return [
            {
                "date": "2024-10-20T19:01:00+00:00",
                "lap_number": 1,
                "category": "Flag",
                "flag": "GREEN",
                "message": "GREEN LIGHT - PIT EXIT OPEN",
            },
            {
                "date": "2024-10-20T19:12:00+00:00",
                "lap_number": 5,
                "category": "SafetyCar",
                "message": "VIRTUAL SAFETY CAR DEPLOYED",
            },
            {
                "date": "2024-10-20T19:15:00+00:00",
                "lap_number": 7,
                "category": "Other",
                "message": "CAR 1 (VER) TIME 1:37.100 DELETED - TRACK LIMITS",
            },
        ]


def _app_client() -> TestClient:
    app = FastAPI()
    app.include_router(router)
    set_client_provider(lambda: _FakeClient())
    return TestClient(app)


def test_weekends_filters_cancelled() -> None:
    client = _app_client()
    res = client.get("/api/telemetry/weekends?year=2024")
    assert res.status_code == 200
    data = res.json()
    assert len(data["weekends"]) == 1
    assert data["weekends"][0]["meeting_key"] == 10


def test_session_summary_sector_colors() -> None:
    client = _app_client()
    res = client.get("/api/telemetry/session/9617/summary")
    assert res.status_code == 200
    data = res.json()
    lec, ver = data["drivers"]
    assert lec["code"] == "LEC"
    assert lec["laps"][0]["s1_status"] == "purple"
    assert ver["laps"][0]["s1_status"] == "green"


def test_car_data_2026_null_drs_hides_drs() -> None:
    client = _app_client()
    res_2026 = client.get(
        "/api/telemetry/session/11396/car-data",
        params={
            "driver_number": 16,
            "date_start": "2024-10-20T19:05:00+00:00",
            "date_end": "2024-10-20T19:06:36+00:00",
        },
    )
    assert res_2026.status_code == 200
    assert res_2026.json()["has_drs"] is False

    res_2024 = client.get(
        "/api/telemetry/session/9617/car-data",
        params={
            "driver_number": 16,
            "date_start": "2024-10-20T19:05:00+00:00",
            "date_end": "2024-10-20T19:06:36+00:00",
        },
    )
    assert res_2024.status_code == 200
    assert res_2024.json()["has_drs"] is True


def test_session_strategy_stints_and_pit() -> None:
    client = _app_client()
    res = client.get("/api/telemetry/session/9617/strategy")
    assert res.status_code == 200
    data = res.json()
    assert data["available"] is True
    assert data["max_lap"] == 56
    lec = data["drivers"][0]
    assert lec["code"] == "LEC"
    assert len(lec["stints"]) == 2
    assert lec["stints"][0]["is_fresh"] is True
    assert lec["stints"][1]["is_fresh"] is False
    assert lec["stints"][1]["tyre_age_at_start"] == 2
    assert lec["pit_stops"][0]["lap_number"] == 26
    assert lec["pit_stops"][0]["pit_duration"] == 23.4


def test_session_comms_radio_and_race_control() -> None:
    client = _app_client()
    res = client.get("/api/telemetry/session/9617/comms")
    assert res.status_code == 200
    data = res.json()
    assert data["available"] is True
    assert len(data["radio"]) == 1
    assert data["radio"][0]["code"] == "LEC"
    assert data["flag_banner"]["status"] == "VSC"
    assert [rc["event_type"] for rc in data["race_control"]] == [
        "GREEN",
        "VSC",
        "TRACK_LIMITS",
    ]
