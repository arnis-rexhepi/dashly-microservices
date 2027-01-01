"""Applies database migrations (Alembic) before the service starts."""

import os
from pathlib import Path

from alembic import command
from alembic.config import Config

# The service folder holds alembic.ini and migrations/; the package is installed in editable mode.
_SERVICE_DIR = Path(__file__).resolve().parents[2]


def alembic_config(database_url: str) -> Config:
    """Alembic settings pointing at this service's migrations and the given database."""
    ini = Path(os.environ.get("ALEMBIC_CONFIG", _SERVICE_DIR / "alembic.ini"))
    config = Config(str(ini))
    # ConfigParser treats % as interpolation; passwords may contain it.
    config.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
    return config


def upgrade_to_head(database_url: str) -> None:
    """Brings the database schema up to date. Safe to run on every start."""
    command.upgrade(alembic_config(database_url), "head")
