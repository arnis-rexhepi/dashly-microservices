"""Settings of the courier simulator."""

from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

from delivery.paths import find_upwards

# Found in the repo when running from source; the Docker image sets SIMULATOR_SEED_FILE.
_REPO_SEED = find_upwards("seed", "demo-data.json")


class SimulatorSettings(BaseSettings):
    """Read from environment variables."""

    model_config = SettingsConfigDict(extra="ignore", frozen=True)

    gateway_url: str = "http://localhost:8080"
    simulator_couriers: int = Field(default=8, ge=1, le=200)
    demo_user_password: str = "dashly-demo-2026"  # noqa: S105 - the public demo password from .env.example
    log_level: str = "info"
    # Demo data: used only to give each bot the vehicle its account has in the seed.
    simulator_seed_file: Path = _REPO_SEED
    # Speeds things up for demos (2.0 = twice as fast as a real courier).
    simulator_speed_factor: float = Field(default=1.0, gt=0, le=20)
    # Seconds between two polls / location reports.
    simulator_tick_seconds: float = Field(default=2.0, ge=0.5, le=30)
    # Share of offers the bots turn down, to exercise the re-offer path.
    simulator_decline_rate: float = Field(default=0.1, ge=0, le=1)
    # Centre of Prishtina.
    city_lat: float = 42.6629
    city_lng: float = 21.1655
    # Bots start and wander within this distance of the city centre.
    city_radius_m: float = Field(default=3000, gt=0)
