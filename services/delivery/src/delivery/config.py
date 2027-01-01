"""Settings read from environment variables."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

from delivery.paths import find_upwards

# Found in the repo when running from source; the Docker image sets CONTRACTS_DIR.
_REPO_SCHEMAS = find_upwards("packages", "contracts", "schemas")


class Settings(BaseSettings):
    """Everything the delivery service can be configured with."""

    model_config = SettingsConfigDict(
        extra="ignore", frozen=True, validate_by_name=True, validate_by_alias=True
    )

    service_name: str = Field(default="delivery", alias="OTEL_SERVICE_NAME")
    service_version: str = "dev"
    port: int = 8085
    log_level: str = "info"

    database_url: str = "postgresql+asyncpg://delivery:delivery-dev@localhost:5435/delivery"
    rabbitmq_url: str = "amqp://dashly:dashly-dev@localhost:5672"
    redis_url: str = "redis://localhost:6379/2"
    auth_jwks_url: str = "http://localhost:8081/.well-known/jwks.json"
    otel_exporter_otlp_endpoint: str | None = None
    contracts_dir: Path = _REPO_SCHEMAS

    # Prefix for every Redis key, so tests and other tenants of the same Redis never collide.
    redis_key_prefix: str = "delivery:"
    # Time zone used for "today" in courier stats. Kosovo has no zone of its own in the
    # IANA database, so we use Tirane, which keeps the same clock (CET with EU summer time).
    city_timezone: str = "Europe/Tirane"

    # Matching rules.
    offer_timeout_seconds: int = Field(default=30, ge=5)
    search_radius_meters: int = Field(default=5000, ge=100)
    max_offers: int = Field(default=5, ge=1)
    search_timeout_seconds: int = Field(default=180, ge=10)
    dispatcher_interval_seconds: float = Field(default=1.0, gt=0)

    # A courier who sends no position for this long drops out of matching.
    location_ttl_seconds: int = Field(default=60, ge=5)
    # At most one live location event per courier per this many milliseconds.
    location_publish_interval_ms: int = Field(default=1000, ge=100)
    # How often a courier's last position is copied from Redis into Postgres.
    location_persist_interval_seconds: int = Field(default=10, ge=1)


@lru_cache
def get_settings() -> Settings:
    """Returns the settings, read once per process."""
    return Settings()
