from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "DrainScope SaaS API"
    app_version: str = "0.1.0"
    app_env: str = "development"
    gis_data_dir: Path = Path("../../packages/gis-pipeline/data/out")
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    log_level: str = "INFO"
    oidc_issuer: str = ""
    oidc_audience: str = ""
    oidc_jwks_url: str = ""
    oidc_workspace_claim: str = "workspace_id"
    incident_reviewer_subjects: str = ""
    rate_limit_redis_url: str = ""
    rate_limit_requests_per_window: int = Field(default=120, ge=1, le=100_000)
    rate_limit_window_seconds: int = Field(default=60, ge=1, le=86_400)
    simulation_cache_ttl_seconds: int = Field(default=300, ge=0, le=86_400)
    simulation_cache_max_response_bytes: int = Field(
        default=2_000_000, ge=0, le=50_000_000
    )
    forecast_shared_cache_ttl_seconds: int = Field(default=900, ge=0, le=86_400)
    forecast_fallback_cache_ttl_seconds: int = Field(default=60, ge=0, le=900)
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    nvidia_api_key: str = ""
    nvidia_base_url: str = "https://integrate.api.nvidia.com/v1"
    nvidia_model: str = "nvidia/nemotron-3.5-lightning-30b-a3b"
    llm_provider_priority: str = "gemini,nvidia"
    serpapi_api_key: str = ""
    search_provider_priority: str = "gemini,serpapi,none"
    web_research_cache_ttl_hours: int = Field(default=168, ge=0, le=8760)

    @property
    def llm_provider_order(self) -> list[str]:
        return [p.strip() for p in self.llm_provider_priority.split(",") if p.strip()]

    @property
    def search_provider_order(self) -> list[str]:
        return [p.strip() for p in self.search_provider_priority.split(",") if p.strip()]

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def incident_reviewer_subject_list(self) -> set[str]:
        return {
            subject.strip()
            for subject in self.incident_reviewer_subjects.split(",")
            if subject.strip()
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()
