"""Transactional outbox: makes "change the database and publish an event" atomic.

Writing to Postgres and publishing to RabbitMQ are two systems; if the service crashed
between them, one would happen without the other. Instead, the event is inserted into
the `outbox` table in the same transaction as the business change, and a relay
publishes outbox rows afterwards. Delivery is at-least-once, so consumers drop repeats
with their inbox.
"""

import asyncio
import contextlib
import json
import uuid
from collections.abc import Callable
from datetime import timedelta
from typing import Any

from opentelemetry import propagate, trace
from opentelemetry.trace import SpanKind
from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from delivery.clock import iso, utcnow
from delivery.contracts import ContractError, ContractValidator, routing_key
from delivery.db import SessionFactory, transaction
from delivery.logging import get_logger
from delivery.messaging.publishing import Publisher, Publishing
from delivery.messaging.topology import EVENTS_EXCHANGE, HEADER_REQUEST_ID
from delivery.metrics import MESSAGES_PUBLISHED, OUTBOX_PENDING
from delivery.models import OutboxRow, ProcessedMessage
from delivery.request_context import current_request_id

log = get_logger(__name__)
tracer = trace.get_tracer("delivery.outbox")


def trace_headers() -> dict[str, str]:
    """The current trace context and request id, as message headers."""
    headers: dict[str, str] = {}
    propagate.inject(headers)
    request_id = current_request_id()
    if request_id:
        headers[HEADER_REQUEST_ID] = request_id
    return headers


def build_envelope(
    source: str, event_type: str, data: dict[str, Any], correlation_id: str | None, version: int = 1
) -> dict[str, Any]:
    """Wraps event data in the shared envelope with a fresh, time-ordered id."""
    envelope: dict[str, Any] = {
        "id": str(uuid.uuid7()),
        "type": event_type,
        "version": version,
        "source": source,
        "occurredAt": iso(utcnow()),
        "data": data,
    }
    if correlation_id:
        envelope["correlationId"] = correlation_id
    return envelope


class OutboxWriter:
    """Adds events to the outbox, checking each against its schema first.

    A broken event fails the request here instead of poisoning other services later.
    """

    def __init__(self, source: str, validator: ContractValidator) -> None:
        self._source = source
        self._validator = validator

    async def enqueue(
        self,
        session: AsyncSession,
        event_type: str,
        data: dict[str, Any],
        correlation_id: str | None = None,
        version: int = 1,
    ) -> str:
        """Stores the event in the outbox inside the caller's transaction; returns its id."""
        try:
            self._validator.validate_data(event_type, version, data)
        except ContractError as exc:
            raise ContractError(f"event {event_type} breaks its contract: {exc}") from exc
        envelope = build_envelope(self._source, event_type, data, correlation_id, version)
        await session.execute(
            insert(OutboxRow).values(
                id=uuid.UUID(envelope["id"]),
                routing_key=routing_key(event_type, version),
                payload=envelope,
                # Remember the trace and request id so the relay continues the same trace
                # when it publishes later, from another task.
                headers=trace_headers(),
                # clock_timestamp() (not now()) keeps events of one transaction in order.
                created_at=func.clock_timestamp(),
            )
        )
        return str(envelope["id"])


class OutboxRelay:
    """Publishes outbox rows in creation order and marks them as sent."""

    def __init__(
        self,
        sessions: SessionFactory,
        publisher: Publisher,
        interval: float = 0.2,
        batch_size: int = 100,
        retention: timedelta = timedelta(days=3),
        is_ready: Callable[[], bool] = lambda: True,
    ) -> None:
        self._sessions = sessions
        # Publishing waits until the broker connection is up and every consumer queue is
        # declared, so nothing is attempted against a half-built topology.
        self._is_ready = is_ready
        self._publisher = publisher
        self._interval = interval
        self._batch_size = batch_size
        self._retention = retention

    async def run(self, stop: asyncio.Event) -> None:
        """Publishes until `stop` is set."""
        loop = asyncio.get_running_loop()
        next_housekeeping = loop.time()
        failures = 0
        while not stop.is_set():
            sent = 0
            if self._is_ready():
                try:
                    sent = await self.publish_batch()
                    failures = 0
                except Exception as exc:  # noqa: BLE001 - keep relaying; the row stays unsent and is retried
                    failures += 1
                    log.warning("outbox publish failed, will retry", error=str(exc), failures=failures)
            if loop.time() >= next_housekeeping:
                await self._housekeeping()
                next_housekeeping = loop.time() + 30
            if sent == 0 or failures:
                # Back off while publishing keeps failing (e.g. an event nobody is bound for yet).
                pause = min(self._interval * 2**failures, 5.0)
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(stop.wait(), timeout=pause)

    async def publish_batch(self) -> int:
        """Locks a batch of unsent rows, publishes them in order and marks them sent.

        SKIP LOCKED lets several replicas run relays without sending the same row twice
        at the same time. On the first failure the batch stops, so later events never
        overtake earlier ones.
        """
        sent = 0
        error: Exception | None = None
        async with transaction(self._sessions) as session:
            rows = (
                await session.execute(
                    select(OutboxRow.id, OutboxRow.routing_key, OutboxRow.payload, OutboxRow.headers)
                    .where(OutboxRow.published_at.is_(None))
                    .order_by(OutboxRow.created_at, OutboxRow.id)
                    .limit(self._batch_size)
                    .with_for_update(skip_locked=True)
                )
            ).all()
            for row_id, key, payload, headers in rows:
                try:
                    await self._publish_one(str(row_id), key, payload, headers or {})
                except Exception as exc:  # noqa: BLE001 - recorded on the row, re-raised after commit
                    await session.execute(
                        update(OutboxRow)
                        .where(OutboxRow.id == row_id)
                        .values(attempts=OutboxRow.attempts + 1, last_error=str(exc)[:1000])
                    )
                    error = exc
                    break
                await session.execute(
                    update(OutboxRow)
                    .where(OutboxRow.id == row_id)
                    .values(published_at=func.now(), attempts=OutboxRow.attempts + 1)
                )
                sent += 1
        if error is not None:
            raise error
        return sent

    async def _publish_one(
        self, row_id: str, key: str, payload: dict[str, Any], stored: dict[str, str]
    ) -> None:
        # Continue the trace of the request that created the event.
        parent = propagate.extract(stored)
        with tracer.start_as_current_span(
            f"publish {key}",
            context=parent,
            kind=SpanKind.PRODUCER,
            attributes={
                "messaging.system": "rabbitmq",
                "messaging.destination.name": EVENTS_EXCHANGE,
                "messaging.rabbitmq.destination.routing_key": key,
                "messaging.message.id": row_id,
            },
        ) as span:
            headers: dict[str, Any] = dict(stored)
            propagate.inject(headers)
            try:
                await self._publisher.publish(
                    Publishing(
                        exchange=EVENTS_EXCHANGE,
                        routing_key=key,
                        message_id=row_id,
                        type=str(payload.get("type", "")),
                        body=json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode(),
                        headers=headers,
                    )
                )
            except Exception as exc:
                span.record_exception(exc)
                raise
        MESSAGES_PUBLISHED.labels(key).inc()

    async def _housekeeping(self) -> None:
        """Updates the pending gauge and deletes old sent rows and old inbox entries."""
        try:
            async with transaction(self._sessions) as session:
                pending = await session.scalar(
                    select(func.count()).select_from(OutboxRow).where(OutboxRow.published_at.is_(None))
                )
                OUTBOX_PENDING.set(pending or 0)
                now = utcnow()
                await session.execute(delete(OutboxRow).where(OutboxRow.published_at < now - self._retention))
                await session.execute(
                    delete(ProcessedMessage).where(ProcessedMessage.processed_at < now - timedelta(days=14))
                )
        except Exception as exc:  # noqa: BLE001 - housekeeping is best effort
            log.warning("outbox housekeeping failed", error=str(exc))
