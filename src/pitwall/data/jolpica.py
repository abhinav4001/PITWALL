"""Throttled, paginated, disk-cached client for the Jolpica-F1 (Ergast) API.

Replaces the deprecated ``ergast.com`` endpoints with ``https://api.jolpi.ca/ergast/f1/``.
Enforces Jolpica-F1's free-tier limits (4 req/s, 500 req/hr), handles ``limit``
(max 100) + ``offset`` pagination automatically, sets a clean ``User-Agent``,
and caches responses on disk and in memory.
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
_DEFAULT_CACHE_DIR = _PROJECT_ROOT / "data" / "cache" / "jolpica"
_MAX_MEM_CACHE = 512
BASE_URL = "https://api.jolpi.ca/ergast/f1"
MAX_LIMIT = 100


class JolpicaError(RuntimeError):
    """Raised when Jolpica-F1 cannot satisfy a request."""


class _WindowThrottle:
    """Sliding-window rate limiter enforcing both per-second and per-hour caps."""

    def __init__(self, max_per_second: int = 4, max_per_hour: int = 500) -> None:
        self.max_per_second = max_per_second
        self.max_per_hour = max_per_hour
        self._lock = asyncio.Lock()
        self._sec_window: deque[float] = deque()
        self._hour_window: deque[float] = deque()
        self._penalised_until = 0.0

    async def acquire(self) -> None:
        while True:
            wait = 0.0
            async with self._lock:
                now = time.monotonic()
                if now < self._penalised_until:
                    wait = self._penalised_until - now
                else:
                    while self._sec_window and now - self._sec_window[0] >= 1.0:
                        self._sec_window.popleft()
                    while self._hour_window and now - self._hour_window[0] >= 3600.0:
                        self._hour_window.popleft()

                    if self.max_per_second > 0 and len(self._sec_window) >= self.max_per_second:
                        wait = max(wait, 1.0 - (now - self._sec_window[0]) + 0.01)
                    if self.max_per_hour > 0 and len(self._hour_window) >= self.max_per_hour:
                        wait = max(wait, 3600.0 - (now - self._hour_window[0]) + 0.05)

                    if wait <= 0:
                        self._sec_window.append(now)
                        self._hour_window.append(now)
                        return

            await asyncio.sleep(wait)

    async def penalise(self, seconds: float) -> None:
        async with self._lock:
            self._penalised_until = max(self._penalised_until, time.monotonic() + seconds)


class JolpicaClient:
    """Async, rate-limited, paginated, cached Jolpica-F1 client."""

    def __init__(
        self,
        *,
        cache_dir: str | Path = _DEFAULT_CACHE_DIR,
        max_per_second: int = 4,
        max_per_hour: int = 500,
        timeout: float = 20.0,
        max_retries: int = 4,
        user_agent: str = "PitWall/2.0 (+https://github.com/abhinav4001/PITWALL)",
    ) -> None:
        self.cache_dir = Path(cache_dir)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.max_retries = max_retries
        self._throttle = _WindowThrottle(
            max_per_second=max_per_second,
            max_per_hour=max_per_hour,
        )
        self._mem_cache: OrderedDict[str, tuple[float, dict[str, Any]]] = OrderedDict()
        self._client = httpx.AsyncClient(
            timeout=timeout,
            headers={"User-Agent": user_agent, "Accept": "application/json"},
            follow_redirects=True,
        )
        self._closed = False

    async def aclose(self) -> None:
        if self._closed:
            return
        self._closed = True
        await self._client.aclose()

    async def __aenter__(self) -> JolpicaClient:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()

    def _cache_key(self, path: str, params: dict[str, Any]) -> str:
        payload = json.dumps(params, sort_keys=True, default=str)
        return hashlib.sha1(f"{path}|{payload}".encode()).hexdigest()[:20]

    def _cache_path(self, path: str, params: dict[str, Any]) -> Path:
        safe = path.strip("/").replace("/", "_") or "root"
        return self.cache_dir / f"{safe}_{self._cache_key(path, params)}.json"

    def _cache_set(self, key: str, ts: float, data: dict[str, Any]) -> None:
        self._mem_cache[key] = (ts, data)
        self._mem_cache.move_to_end(key)
        while len(self._mem_cache) > _MAX_MEM_CACHE:
            self._mem_cache.popitem(last=False)

    async def _request(
        self,
        path: str,
        params: dict[str, Any] | None = None,
        *,
        ttl: float | None = 300.0,
        use_cache: bool = True,
    ) -> dict[str, Any] | None:
        if self._closed:
            raise JolpicaError("client is closed")
        clean_params = {k: v for k, v in (params or {}).items() if v is not None}
        key = self._cache_key(path, clean_params)

        if use_cache and key in self._mem_cache:
            ts, cached = self._mem_cache[key]
            if ttl is None or (time.time() - ts) <= ttl:
                self._mem_cache.move_to_end(key)
                return cached

        cache_file = self._cache_path(path, clean_params)
        if use_cache and cache_file.exists():
            age = time.time() - cache_file.stat().st_mtime
            if ttl is None or age <= ttl:
                try:
                    with cache_file.open(encoding="utf-8") as handle:
                        data = json.load(handle)
                    if isinstance(data, dict):
                        self._cache_set(key, cache_file.stat().st_mtime, data)
                        return data
                except (OSError, json.JSONDecodeError):
                    logger.warning("jolpica: unreadable cache %s", cache_file)

        url = f"{BASE_URL}/{path.lstrip('/')}"
        delay = 1.5
        for _ in range(self.max_retries):
            await self._throttle.acquire()
            try:
                response = await self._client.get(url, params=clean_params)
            except httpx.HTTPError as exc:
                logger.warning("jolpica: %s failed (%s)", path, exc)
                await asyncio.sleep(delay)
                delay *= 2
                continue

            if response.status_code == 429:
                await self._throttle.penalise(delay)
                logger.warning("jolpica: 429 on %s, backing off %.1fs", path, delay)
                await asyncio.sleep(delay + random.uniform(0, 0.3))
                delay *= 2
                continue

            if response.status_code == 404:
                return None

            if response.status_code >= 500:
                await asyncio.sleep(delay)
                delay *= 2
                continue

            if response.status_code != 200:
                logger.warning("jolpica: HTTP %s on %s", response.status_code, path)
                return None

            try:
                data = response.json()
            except ValueError:
                logger.warning("jolpica: non-JSON response on %s", path)
                return None

            if use_cache and isinstance(data, dict):
                self._cache_set(key, time.time(), data)
                try:
                    with cache_file.open("w", encoding="utf-8") as handle:
                        json.dump(data, handle)
                except OSError:
                    logger.warning("jolpica: could not write cache %s", cache_file)
            return data if isinstance(data, dict) else None

        logger.warning("jolpica: giving up on %s after %s attempts", path, self.max_retries)
        return None

    async def _paginated(
        self,
        path: str,
        extract_fn: Any,
        *,
        limit: int = MAX_LIMIT,
        ttl: float | None = 300.0,
    ) -> list[dict[str, Any]]:
        """Fetch all pages for a Jolpica MRData list endpoint (max limit 100)."""
        page_limit = max(1, min(limit, MAX_LIMIT))
        offset = 0
        items: list[dict[str, Any]] = []

        while True:
            data = await self._request(
                path,
                params={"limit": page_limit, "offset": offset},
                ttl=ttl,
            )
            if not data:
                break
            mr = data.get("MRData") or {}
            page_items = extract_fn(mr) or []
            if not page_items:
                break
            items.extend(page_items)
            total = int(mr.get("total") or 0)
            offset += len(page_items)
            if offset >= total or len(page_items) < page_limit:
                break

        return items

    async def get_season_schedule(
        self, year: int | str = "current", *, ttl: float | None = 900.0
    ) -> list[dict[str, Any]]:
        """Return all races in a season's calendar, handling pagination."""
        return await self._paginated(
            f"{year}.json",
            lambda mr: (mr.get("RaceTable") or {}).get("Races", []),
            ttl=ttl,
        )

    async def get_driver_standings(
        self,
        year: int | str = "current",
        *,
        round_num: int | None = None,
        ttl: float | None = 300.0,
    ) -> dict[str, Any]:
        """Return driver standings metadata + rows for a season (or specific round)."""
        path = (
            f"{year}/{round_num}/driverstandings.json"
            if round_num is not None
            else f"{year}/driverstandings.json"
        )
        data = await self._request(
            path,
            params={"limit": MAX_LIMIT, "offset": 0},
            ttl=ttl,
        )
        if not data:
            return {"season": None, "round": None, "standings": []}
        lists = ((data.get("MRData") or {}).get("StandingsTable") or {}).get(
            "StandingsLists", []
        )
        if not lists:
            return {"season": None, "round": None, "standings": []}
        top = lists[0]
        return {
            "season": top.get("season"),
            "round": int(top["round"]) if top.get("round") else None,
            "standings": top.get("DriverStandings", []),
        }

    async def get_constructor_standings(
        self,
        year: int | str = "current",
        *,
        round_num: int | None = None,
        ttl: float | None = 300.0,
    ) -> dict[str, Any]:
        """Return constructor standings metadata + rows for a season (or specific round)."""
        path = (
            f"{year}/{round_num}/constructorstandings.json"
            if round_num is not None
            else f"{year}/constructorstandings.json"
        )
        data = await self._request(
            path,
            params={"limit": MAX_LIMIT, "offset": 0},
            ttl=ttl,
        )
        if not data:
            return {"season": None, "round": None, "standings": []}
        lists = ((data.get("MRData") or {}).get("StandingsTable") or {}).get(
            "StandingsLists", []
        )
        if not lists:
            return {"season": None, "round": None, "standings": []}
        top = lists[0]
        return {
            "season": top.get("season"),
            "round": int(top["round"]) if top.get("round") else None,
            "standings": top.get("ConstructorStandings", []),
        }

    async def get_race_results(
        self,
        year: int | str,
        round_num: int | str | None = None,
        *,
        ttl: float | None = 900.0,
    ) -> list[dict[str, Any]]:
        """Return race results for a season or specific round."""
        path = (
            f"{year}/{round_num}/results.json"
            if round_num is not None
            else f"{year}/results.json"
        )
        return await self._paginated(
            path,
            lambda mr: (mr.get("RaceTable") or {}).get("Races", []),
            ttl=ttl,
        )

    async def get_qualifying_results(
        self,
        year: int | str,
        round_num: int | str,
        *,
        ttl: float | None = 3600.0,
    ) -> list[dict[str, Any]]:
        """Return qualifying results (Q1/Q2/Q3) for a specific round."""
        return await self._paginated(
            f"{year}/{round_num}/qualifying.json",
            lambda mr: (mr.get("RaceTable") or {}).get("Races", []),
            ttl=ttl,
        )

    async def get_sprint_results(
        self,
        year: int | str,
        round_num: int | str,
        *,
        ttl: float | None = 3600.0,
    ) -> list[dict[str, Any]]:
        """Return sprint race results for a specific round (empty on non-sprint weekends)."""
        return await self._paginated(
            f"{year}/{round_num}/sprint.json",
            lambda mr: (mr.get("RaceTable") or {}).get("Races", []),
            ttl=ttl,
        )
