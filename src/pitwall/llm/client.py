"""LLM client for PitWall strategy chat.

Provides a unified interface for different LLM providers (OpenAI-compatible,
Ollama, etc.) with structured output for strategy responses.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from typing import Any, Literal

import httpx

from pitwall.config import get_settings

logger = logging.getLogger(__name__)


@dataclass
class LLMResponse:
    """Structured response from the LLM."""
    content: str
    model: str
    usage: dict[str, int] | None = None
    raw: dict[str, Any] | None = None


class LLMClient:
    """Async client for LLM providers with OpenAI-compatible API."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
        timeout: float = 30.0,
        max_retries: int = 2,
    ) -> None:
        settings = get_settings()
        self.base_url = (base_url or str(settings.llm_base_url)).rstrip("/")
        self.api_key = api_key or settings.llm_api_key.get_secret_value()
        self.model = model or settings.intent_model or settings.insight_model or "gpt-4o-mini"
        self.timeout = timeout
        self.max_retries = max_retries
        self._client: httpx.AsyncClient | None = None
        self._available = bool(self.api_key and self.base_url)

    @property
    def available(self) -> bool:
        return self._available

    async def _ensure_client(self) -> httpx.AsyncClient:
        if self._client is None:
            headers = {"Content-Type": "application/json"}
            if self.api_key:
                headers["Authorization"] = f"Bearer {self.api_key}"
            self._client = httpx.AsyncClient(
                base_url=self.base_url,
                headers=headers,
                timeout=self.timeout,
                follow_redirects=True,
            )
        return self._client

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def chat_completion(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float = 0.3,
        max_tokens: int = 1000,
        response_format: Literal["text", "json_object"] = "text",
    ) -> LLMResponse | None:
        """Send a chat completion request."""
        if not self._available:
            logger.debug("LLM client not configured (missing API key or base URL)")
            return None

        client = await self._ensure_client()
        payload = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if response_format == "json_object":
            payload["response_format"] = {"type": "json_object"}

        for attempt in range(self.max_retries + 1):
            try:
                response = await client.post("/chat/completions", json=payload)
                if response.status_code == 429:
                    # Rate limited - back off
                    import asyncio
                    await asyncio.sleep(2 ** attempt)
                    continue
                if response.status_code >= 500:
                    await asyncio.sleep(1.5 ** attempt)
                    continue
                response.raise_for_status()
                data = response.json()
                choice = data.get("choices", [{}])[0]
                message = choice.get("message", {})
                return LLMResponse(
                    content=message.get("content", ""),
                    model=data.get("model", self.model),
                    usage=data.get("usage"),
                    raw=data,
                )
            except httpx.HTTPError as exc:
                logger.warning(
                    "LLM request failed (attempt %d/%d): %s",
                    attempt + 1,
                    self.max_retries + 1,
                    exc,
                )
                if attempt == self.max_retries:
                    return None

        return None


# Global client instance (initialized on first use)
_llm_client: LLMClient | None = None


def get_llm_client() -> LLMClient:
    """Get or create the global LLM client."""
    global _llm_client
    if _llm_client is None:
        _llm_client = LLMClient()
    return _llm_client


async def generate_strategy_insight(
    context: str,
    query: str,
    driver_data: dict[str, Any] | None = None,
) -> str | None:
    """Generate a natural language strategy insight using the LLM.

    Falls back to None if LLM is unavailable.
    """
    client = get_llm_client()
    if not client.available:
        return None

    system_prompt = """You are a Formula 1 race engineer providing strategy insights.
    Be concise, precise, and use racing terminology. Reference specific data points.
    Never invent numbers - only interpret the data provided."""

    user_prompt = f"""Race Context:
{context}

Driver Data:
{json.dumps(driver_data, indent=2) if driver_data else "Not available"}

Question: {query}

Provide a concise strategy answer (max 3 sentences) referencing the data above."""

    response = await client.chat_completion([
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ], temperature=0.3, max_tokens=500)

    return response.content if response else None