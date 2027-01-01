"""Fixtures for tests against the real Postgres, Redis and RabbitMQ.

Skipped unless TEST_DATABASE_URL, REDIS_URL and RABBITMQ_URL are set. Each test run
creates a throwaway database (TEST_DATABASE_URL must be a superuser connection, e.g.
postgresql+asyncpg://postgres:...@localhost:5435/postgres), a unique Redis key prefix
and unique queue names, and removes them all afterwards.
"""

import asyncio
import os
import uuid
from collections.abc import AsyncIterator, Iterator

import asyncpg
import pytest
from redis.asyncio import Redis
from sqlalchemy import text
from sqlalchemy.engine import make_url

from delivery.config import Settings
from delivery.container import Container
from delivery.migrate import upgrade_to_head
from tests.auth_keys import TestKeys
from tests.integration.infra import MISSING


def _asyncpg_dsn(url: str) -> str:
    return make_url(url).set(drivername="postgresql").render_as_string(hide_password=False)


def _service_url(admin_url: str, database: str) -> str:
    """The admin URL pointed at another database, in the form the service expects.

    CI and the Go and Node tests share one `postgres://...?sslmode=disable` URL;
    SQLAlchemy needs the asyncpg driver named, and asyncpg has no `sslmode` option.
    """
    url = make_url(admin_url).set(drivername="postgresql+asyncpg", database=database)
    return url.difference_update_query(["sslmode"]).render_as_string(hide_password=False)


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    """A fresh database with every migration applied, dropped at the end."""
    if MISSING:
        pytest.skip("integration env not set")
    admin_url = os.environ["TEST_DATABASE_URL"]
    name = f"delivery_test_{uuid.uuid4().hex[:10]}"

    async def admin(sql: str) -> None:
        conn = await asyncpg.connect(_asyncpg_dsn(admin_url))
        try:
            await conn.execute(sql)
        finally:
            await conn.close()

    asyncio.run(admin(f'CREATE DATABASE "{name}"'))
    url = _service_url(admin_url, name)
    try:
        upgrade_to_head(url)
        yield url
    finally:
        asyncio.run(admin(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))


@pytest.fixture
def settings(database_url: str) -> Settings:
    """Settings pointing at the throwaway database and a unique Redis key prefix."""
    return Settings(
        database_url=database_url,
        redis_url=os.environ["REDIS_URL"],
        rabbitmq_url=os.environ["RABBITMQ_URL"],
        redis_key_prefix=f"delivery-test-{uuid.uuid4().hex[:8]}:",
        service_name="delivery-test",
    )


@pytest.fixture
def keys() -> TestKeys:
    return TestKeys()


@pytest.fixture
async def container(settings: Settings, keys: TestKeys) -> AsyncIterator[Container]:
    """The real building blocks (database, Redis), without starting RabbitMQ or background loops."""
    built = Container.build(settings, key_resolver=keys.resolve)
    # Every test starts from empty tables so leftovers never get dispatched.
    async with built.engine.begin() as conn:
        await conn.execute(
            text("TRUNCATE deliveries, couriers, pending_order_signals, outbox, processed_messages CASCADE")
        )
    try:
        yield built
    finally:
        await _delete_keys(built.redis, settings.redis_key_prefix)
        await built.redis.aclose()
        await built.engine.dispose()


async def _delete_keys(redis: Redis, prefix: str) -> None:
    keys = [key async for key in redis.scan_iter(match=f"{prefix}*")]
    if keys:
        await redis.delete(*keys)
