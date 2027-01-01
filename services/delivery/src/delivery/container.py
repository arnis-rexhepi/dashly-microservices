"""Builds every long-lived object of the service once, and starts and stops the background work."""

import asyncio
import contextlib
from dataclasses import dataclass, field
from datetime import timedelta

from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncEngine

from delivery.api.health import HealthCheck
from delivery.auth import JwksKeys, KeyResolver, TokenVerifier
from delivery.config import Settings
from delivery.contracts import ContractValidator
from delivery.db import SessionFactory, create_engine, create_session_factory, ping
from delivery.dispatcher import Dispatcher
from delivery.locations import LocationStore
from delivery.logging import get_logger
from delivery.matching import MatchingRules
from delivery.messaging.client import RabbitClient
from delivery.messaging.direct import DirectPublisher
from delivery.messaging.outbox import OutboxRelay, OutboxWriter
from delivery.services.couriers import CourierService
from delivery.services.handlers import EventHandlers
from delivery.services.tracking import TrackingService

log = get_logger(__name__)


def matching_rules(settings: Settings) -> MatchingRules:
    """The matching tunables from the settings."""
    return MatchingRules(
        offer_timeout=timedelta(seconds=settings.offer_timeout_seconds),
        search_radius_m=settings.search_radius_meters,
        max_offers=settings.max_offers,
        search_timeout=timedelta(seconds=settings.search_timeout_seconds),
    )


@dataclass
class Container:
    """The service's building blocks, wired together."""

    settings: Settings
    engine: AsyncEngine
    sessions: SessionFactory
    redis: Redis
    locations: LocationStore
    validator: ContractValidator
    rabbit: RabbitClient
    verifier: TokenVerifier
    outbox: OutboxWriter
    couriers: CourierService
    tracking: TrackingService
    handlers: EventHandlers
    dispatcher: Dispatcher
    relay: OutboxRelay
    _stop: asyncio.Event = field(default_factory=asyncio.Event)
    _tasks: list[asyncio.Task[None]] = field(default_factory=list)

    @classmethod
    def build(cls, settings: Settings, key_resolver: KeyResolver | None = None) -> Container:
        """Creates every object. Nothing connects yet."""
        engine = create_engine(settings.database_url)
        sessions = create_session_factory(engine)
        redis = Redis.from_url(
            settings.redis_url, decode_responses=True, socket_timeout=3, socket_connect_timeout=3
        )
        locations = LocationStore(redis, settings.redis_key_prefix, settings.location_ttl_seconds)
        validator = ContractValidator(settings.contracts_dir)
        rabbit = RabbitClient(settings.rabbitmq_url, settings.service_name, validator)
        outbox = OutboxWriter(settings.service_name, validator)
        return cls(
            settings=settings,
            engine=engine,
            sessions=sessions,
            redis=redis,
            locations=locations,
            validator=validator,
            rabbit=rabbit,
            verifier=TokenVerifier(key_resolver or JwksKeys(settings.auth_jwks_url)),
            outbox=outbox,
            couriers=CourierService(
                sessions,
                locations,
                outbox,
                DirectPublisher(settings.service_name, validator, rabbit),
                timezone=settings.city_timezone,
                publish_interval_ms=settings.location_publish_interval_ms,
                persist_interval_seconds=settings.location_persist_interval_seconds,
            ),
            tracking=TrackingService(sessions, locations),
            handlers=EventHandlers(sessions, locations),
            dispatcher=Dispatcher(
                sessions,
                locations,
                outbox,
                matching_rules(settings),
                interval_seconds=settings.dispatcher_interval_seconds,
            ),
            relay=OutboxRelay(sessions, rabbit, is_ready=rabbit.is_connected),
        )

    async def start(self) -> None:
        """Connects to RabbitMQ (in the background) and starts the relay and the dispatcher."""
        self.rabbit.add_consumer(self.handlers.consumer())
        await self.rabbit.start()
        self._tasks = [
            asyncio.create_task(self.relay.run(self._stop), name="outbox-relay"),
            asyncio.create_task(self.dispatcher.run(self._stop), name="dispatcher"),
        ]
        log.info("background work started")

    async def stop(self) -> None:
        """Stops background work, lets running message handlers finish, then closes connections."""
        self._stop.set()
        if self._tasks:
            _, pending = await asyncio.wait(self._tasks, timeout=10)
            for task in pending:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task
        await self.rabbit.close()
        await self.redis.aclose()
        await self.engine.dispose()
        log.info("stopped")

    def health_checks(self) -> dict[str, HealthCheck]:
        """The dependencies `/health/ready` reports on."""
        return {
            "postgres": lambda: ping(self.engine),
            "redis": self.locations.ping,
            "rabbitmq": self.rabbit.check,
        }
