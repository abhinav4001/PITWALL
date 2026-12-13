"""Throttled, cached client for the OpenF1 API.

Every OpenF1 request in PitWall goes through this module so the upstream API is
never hammered (ground rule GR8).  A single client instance owns:

* one shared :class:`httpx.AsyncClient` (connection pooling),
* a minimum-interval throttle (the free tier 429s after ~4 rapid requests),
* exponential backoff with jitter on ``429``/``5xx``,
* an on-disk response cache so repeated historical queries cost nothing.

Measured upstream behaviour that this module encodes (2026-10-22):

* ``date>=`` / ``date<=`` are **rejected** (HTTP 404).  ``date>`` and ``date<``
  are supported and work correctly when passed through ``httpx``'s ``params``
  dict (the client percent-encodes them, and OpenF1 accepts the encoding).
* Asking for a whole session of ``/location`` or ``/car_data`` for *all*
  drivers returns HTTP 422 ("too much data at once").  Query **per driver**
  or use a **date window** instead.
* A date window returns **all** drivers in a single request, which is the
  correct way to obtain per-second positions for the whole field.
* Team radio lives at ``/team_radio``, **not** ``/radio``.  Each row carries a
  ``recording_url`` pointing at the official F1 static archive; the archive
  files are still served without authentication even though the feed's index
  and live socket are not (see :mod:`pitwall.data.radio`).
* Weather lives at ``/weather`` and is keyed on the **meeting**, not the
  session, so one request covers a whole weekend; each reading carries the
  ``session_key`` it belongs to.

The module never invents data: if the upstream API cannot answer, the caller
receives ``None`` and is expected to surface an explicit ``available: false``
payload (ground rule GR1).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import random
import time
from collections import OrderedDict, deque
from pathlib import Path
from typing import Any

import httpx

logger = logging.getLogger(__name__)

_PROJECT_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_CACHE_DIR = _PROJECT_ROOT / "data" / "cache" / "openf1"
_MAX_MEM_CACHE = 512
BASE_URL = "https://api.openf1.org/v1"

#: Endpoints that return a very large payload for a whole session and
#: therefore must always be queried per driver or windowed.
LARGE_ENDPOINTS = frozenset({"location", "car_data"})


class OpenF1Error(RuntimeError):
    """Raised when OpenF1 cannot satisfy a request."""


class _Throttle:
    """Serialises requests and enforces OpenF1 free-tier limits (3 req/s, 30 req/min)."""

    def __init__(
        self,
        min_interval: float = 0.35,
        *,
        max_per_second: int = 3,
        max_per_minute: int = 30,
    ) -> None:
        self.min_interval = max(0.0, min_interval)
        self.max_per_second = max_per_second if self.min_interval > 0 else 0
        self.max_per_minute = max_per_minute if self.min_interval > 0 else 0
        self._lock = asyncio.Lock()
        self._next_allowed = 0.0
        self._sec_window: deque[float] = deque()
        self._min_window: deque[float] = deque()

    async def acquire(self) -> None:
        if self.min_interval <= 0 and self.max_per_second <= 0 and self.max_per_minute <= 0:
            return
        async with self._lock:
            while True:
                now = time.monotonic()
                wait = max(0.0, self._next_allowed - now)

                while self._sec_window and now - self._sec_window[0] >= 1.0:
                    self._sec_window.popleft()
                while self._min_window and now - self._min_window[0] >= 60.0:
                    self._min_window.popleft()

                if self.max_per_second > 0 and len(self._sec_window) >= self.max_per_second:
                    wait = max(wait, 1.0 - (now - self._sec_window[0]) + 0.01)
                if self.max_per_minute > 0 and len(self._min_window) >= self.max_per_minute:
                    wait = max(wait, 60.0 - (now - self._min_window[0]) + 0.05)

                if wait > 0:
                    await asyncio.sleep(wait)
                    continue

                self._next_allowed = now + self.min_interval
                self._sec_window.append(now)
                self._min_window.append(now)
                return

    async def penalise(self, seconds: float) -> None:
        """Push the next request further out after a 429."""
        async with self._lock:
            self._next_allowed = max(self._next_allowed, time.monotonic() + seconds)


class OpenF1Client:
    """Async, rate-limited, disk-cached OpenF1 client."""

    def __init__(
        self,
        *,
        cache_dir: str | Path = _DEFAULT_CACHE_DIR,
        min_interval: float = 0.35,
        max_per_second: int = 3,
        max_per_minute: int = 30,
        timeout: float = 20.0,
        max_retries: int = 3,
        user_agent: str = "PitWall/2.0 (+https://github.com/abhinav4001/PITWALL)",
        api_key: str | None = None,
        base_url: str | None = None,
    ) -> None:
        import os

        from pitwall.config import get_settings

        self.base_url = (base_url or get_settings().openf1_base_url or BASE_URL).rstrip("/")
        self.cache_dir = Path(cache_dir)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.max_retries = max_retries
        self._throttle = _Throttle(
            min_interval,
            max_per_second=max_per_second,
            max_per_minute=max_per_minute,
        )
        self._mem_cache: OrderedDict[Path, tuple[float, list[dict[str, Any]] | dict[str, Any]]] = (
            OrderedDict()
        )
        headers = {"User-Agent": user_agent}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        elif (key := os.getenv("OPENF1_API_KEY")):
            headers["Authorization"] = f"Bearer {key}"
        self._client = httpx.AsyncClient(
            timeout=timeout,
            headers=headers,
            follow_redirects=True,
        )
        self._closed = False

    async def aclose(self) -> None:
        if self._closed:
            return
        self._closed = True
        await self._client.aclose()

    async def __aenter__(self) -> OpenF1Client:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()

    # ------------------------------------------------------------------
    # internals
    # ------------------------------------------------------------------
    def _cache_path(self, endpoint: str, params: dict[str, Any]) -> Path:
        payload = json.dumps(params, sort_keys=True, default=str)
        digest = hashlib.sha1(f"{endpoint}|{payload}".encode()).hexdigest()
        return self.cache_dir / f"{endpoint}_{digest[:20]}.json"

    def _cache_set(
        self, key: Path, ts: float, value: list[dict[str, Any]] | dict[str, Any]
    ) -> None:
        self._mem_cache[key] = (ts, value)
        self._mem_cache.move_to_end(key)
        while len(self._mem_cache) > _MAX_MEM_CACHE:
            self._mem_cache.popitem(last=False)

    async def _request(
        self,
        endpoint: str,
        params: dict[str, Any] | None = None,
        *,
        ttl: float | None = None,
        use_cache: bool = True,
    ) -> list[dict[str, Any]] | dict[str, Any] | None:
        """Perform a GET against OpenF1, returning parsed JSON or ``None``.

        ``None`` is returned when the API is unreachable or has no data; it is
        never replaced by synthetic rows.
        """
        if self._closed:
            raise OpenF1Error("client is closed")
        params = {k: v for k, v in (params or {}).items() if v is not None}
        cache_file = self._cache_path(endpoint, params)

        if use_cache and cache_file in self._mem_cache:
            ts, cached = self._mem_cache[cache_file]
            if ttl is None or (time.time() - ts) <= ttl:
                self._mem_cache.move_to_end(cache_file)
                return cached

        if use_cache and cache_file.exists():
            age = time.time() - cache_file.stat().st_mtime
            if ttl is None or age <= ttl:
                try:
                    with cache_file.open(encoding="utf-8") as handle:
                        cached = json.load(handle)
                    self._cache_set(cache_file, cache_file.stat().st_mtime, cached)
                    return cached
                except (OSError, json.JSONDecodeError):
                    logger.warning("openf1: unreadable cache %s", cache_file)

        delay = 1.5
        total_backoff = 0.0
        max_backoff_total = 12.0
        for attempt in range(self.max_retries):
            await self._throttle.acquire()
            try:
                response = await self._client.get(f"{self.base_url}/{endpoint}", params=params)
            except httpx.HTTPError as exc:
                logger.warning("openf1: %s failed (%s)", endpoint, exc)
                sleep_for = min(delay, 4.0)
                if total_backoff + sleep_for > max_backoff_total:
                    break
                await asyncio.sleep(sleep_for)
                total_backoff += sleep_for
                delay *= 2
                continue

            if response.status_code == 429:
                sleep_for = min(delay, 4.0) + random.uniform(0, 0.5)
                await self._throttle.penalise(sleep_for)
                logger.warning("openf1: 429 on %s, backing off %.1fs", endpoint, sleep_for)
                if total_backoff + sleep_for > max_backoff_total:
                    break
                await asyncio.sleep(sleep_for)
                total_backoff += sleep_for
                delay *= 2
                continue

            if response.status_code == 404:
                # No data for this query (e.g. a session that never ran).
                return None

            if response.status_code >= 500:
                sleep_for = min(delay, 4.0)
                if total_backoff + sleep_for > max_backoff_total:
                    break
                await asyncio.sleep(sleep_for)
                total_backoff += sleep_for
                delay *= 2
                continue

            if response.status_code != 200:
                logger.warning("openf1: HTTP %s on %s", response.status_code, endpoint)
                return None

            try:
                data = response.json()
            except ValueError:
                logger.warning("openf1: non-JSON response on %s", endpoint)
                return None

            if use_cache:
                self._cache_set(cache_file, time.time(), data)
                try:
                    with cache_file.open("w", encoding="utf-8") as handle:
                        json.dump(data, handle)
                except OSError:
                    logger.warning("openf1: could not write cache %s", cache_file)
            return data

        logger.warning("openf1: giving up on %s after %s attempts", endpoint, self.max_retries)
        return None

    async def _rows(
        self,
        endpoint: str,
        params: dict[str, Any] | None = None,
        *,
        ttl: float | None = None,
    ) -> list[dict[str, Any]]:
        data = await self._request(endpoint, params, ttl=ttl)
        if isinstance(data, list):
            return data
        return []

    # ------------------------------------------------------------------
    # public API
    # ------------------------------------------------------------------
    async def get_sessions(
        self,
        *,
        year: int | None = None,
        circuit_short_name: str | None = None,
        session_key: int | None = None,
        meeting_key: int | None = None,
        ttl: float | None = None,
        include_cancelled: bool = False,
    ) -> list[dict[str, Any]]:
        rows = await self._rows(
            "sessions",
            {
                "year": year,
                "circuit_short_name": circuit_short_name,
                "session_key": session_key,
                "meeting_key": meeting_key,
            },
            ttl=ttl,
        )
        if include_cancelled:
            return rows
        return [row for row in rows if row.get("is_cancelled") is not True]

    async def get_meetings(
        self,
        *,
        year: int | None = None,
        meeting_key: int | None = None,
        ttl: float | None = None,
        include_cancelled: bool = False,
    ) -> list[dict[str, Any]]:
        rows = await self._rows(
            "meetings",
            {"year": year, "meeting_key": meeting_key},
            ttl=ttl,
        )
        if include_cancelled:
            return rows
        return [row for row in rows if row.get("is_cancelled") is not True]

    async def get_drivers(
        self, session_key: int, *, driver_number: int | None = None
    ) -> list[dict[str, Any]]:
        return await self._rows(
            "drivers", {"session_key": session_key, "driver_number": driver_number}
        )

    async def get_location(
        self,
        session_key: int,
        *,
        driver_number: int | None = None,
        date_gt: str | None = None,
        date_lt: str | None = None,
        ttl: float | None = None,
    ) -> list[dict[str, Any]]:
        """Car positions.

        Without ``driver_number`` this returns every driver that reported in
        the window, which is the cheapest way to obtain the whole field at
        once.
        """
        return await self._rows(
            "location",
            {
                "session_key": session_key,
                "driver_number": driver_number,
                "date>": date_gt,
                "date<": date_lt,
            },
            ttl=ttl,
        )

    async def get_car_data(
        self,
        session_key: int,
        *,
        driver_number: int | None = None,
        date_gt: str | None = None,
        date_lt: str | None = None,
        ttl: float | None = None,
    ) -> list[dict[str, Any]]:
        """Telemetry: speed, throttle, brake, gear, rpm and DRS state."""
        return await self._rows(
            "car_data",
            {
                "session_key": session_key,
                "driver_number": driver_number,
                "date>": date_gt,
                "date<": date_lt,
            },
            ttl=ttl,
        )

    async def get_laps(
        self, session_key: int, *, driver_number: int | None = None
    ) -> list[dict[str, Any]]:
        return await self._rows(
            "laps", {"session_key": session_key, "driver_number": driver_number}
        )

    async def get_intervals(
        self,
        session_key: int,
        *,
        driver_number: int | None = None,
        date_gt: str | None = None,
        date_lt: str | None = None,
        ttl: float | None = None,
    ) -> list[dict[str, Any]]:
        """Gaps: ``interval`` is the gap to the car ahead, ``gap_to_leader`` to P1."""
        return await self._rows(
            "intervals",
            {
                "session_key": session_key,
                "driver_number": driver_number,
                "date>": date_gt,
                "date<": date_lt,
            },
            ttl=ttl,
        )

    async def get_stints(
        self, session_key: int, *, driver_number: int | None = None
    ) -> list[dict[str, Any]]:
        return await self._rows(
            "stints", {"session_key": session_key, "driver_number": driver_number}
        )

    async def get_position(
        self,
        session_key: int,
        *,
        driver_number: int | None = None,
        date_gt: str | None = None,
        date_lt: str | None = None,
        ttl: float | None = None,
    ) -> list[dict[str, Any]]:
        """Race order over time.  Contains no coordinates."""
        return await self._rows(
            "position",
            {
                "session_key": session_key,
                "driver_number": driver_number,
                "date>": date_gt,
                "date<": date_lt,
            },
            ttl=ttl,
        )

    async def get_weather(
        self,
        *,
        meeting_key: int | None = None,
        session_key: int | None = None,
        date_gt: str | None = None,
        date_lt: str | None = None,
        ttl: float | None = None,
    ) -> list[dict[str, Any]]:
        """The weather over the track, updated every minute.

        This is the **real** weather feed: air and track temperature,
        humidity, pressure, wind speed and direction, and rainfall.  It is
        keyed on the *meeting* (a whole weekend), so it covers every session
        of the weekend and the ``session_key`` field says which one each
        reading belongs to.
        """
        return await self._rows(
            "weather",
            {
                "meeting_key": meeting_key,
                "session_key": session_key,
                "date>": date_gt,
                "date<": date_lt,
            },
            ttl=ttl,
        )

    async def get_team_radio(
        self,
        session_key: int,
        *,
        driver_number: int | None = None,
        ttl: float | None = None,
    ) -> list[dict[str, Any]]:
        """Team radio calls.

        The endpoint is ``/team_radio`` (not ``/radio``) and each row carries
        a ``recording_url`` pointing at the official F1 static archive.  F1
        does not release radio for every session: coverage fell sharply
        during 2026 and most events carry none at all.
        """
        return await self._rows(
            "team_radio",
            {"session_key": session_key, "driver_number": driver_number},
            ttl=ttl,
        )

    async def get_race_control(self, session_key: int) -> list[dict[str, Any]]:
        return await self._rows("race_control", {"session_key": session_key})

    async def get_pit(
        self, session_key: int, *, driver_number: int | None = None
    ) -> list[dict[str, Any]]:
        return await self._rows(
            "pit", {"session_key": session_key, "driver_number": driver_number}
        )
