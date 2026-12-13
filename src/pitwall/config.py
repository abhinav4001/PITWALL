from functools import lru_cache

from pydantic import AliasChoices, AnyHttpUrl, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PITWALL_", env_file=".env", extra="ignore")

    # LLM settings
    llm_base_url: AnyHttpUrl = "http://localhost:20128/v1"
    llm_api_key: SecretStr = SecretStr("")
    intent_model: str = ""
    insight_model: str = ""
    embedding_model: str = ""

    # Gemini Race Engineer settings (supports unprefixed or PITWALL_-prefixed env vars)
    gemini_api_key: SecretStr = Field(
        default=SecretStr(""),
        validation_alias=AliasChoices("GEMINI_API_KEY", "PITWALL_GEMINI_API_KEY"),
    )
    gemini_model: str = Field(
        default="gemini-2.5-flash",
        validation_alias=AliasChoices("GEMINI_MODEL", "PITWALL_GEMINI_MODEL"),
    )
    llm_timeout_s: float = Field(
        default=20.0,
        validation_alias=AliasChoices("LLM_TIMEOUT_S", "PITWALL_LLM_TIMEOUT_S"),
    )

    # OpenF1 settings
    openf1_base_url: str = Field(
        default="https://api.openf1.org/v1",
        validation_alias=AliasChoices("OPENF1_BASE_URL", "PITWALL_OPENF1_BASE_URL"),
    )
    openf1_api_key: SecretStr = SecretStr("")


@lru_cache
def get_settings() -> Settings:
    return Settings()
