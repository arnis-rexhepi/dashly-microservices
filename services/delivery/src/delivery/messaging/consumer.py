"""Safe message handling: validate, run the handler, then ack, retry later, or dead-letter.

Same behaviour as the Go and Node kits:
- invalid message (breaks its schema) -> straight to the dead-letter queue
- handler succeeds -> ack
- handler says duplicate -> ack and count it
- handler fails -> copy to `<queue>.retry.<n+1>` with `x-retry-count = n+1`, ack the original
- after 3 retries, or a permanent error -> copy to `dashly.dlx` with the reason, ack the original
"""

import time
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, Protocol

from aio_pika.abc import AbstractIncomingMessage
from opentelemetry import propagate, trace
from opentelemetry.trace import SpanKind, Status, StatusCode

from delivery.contracts import ContractError, ContractValidator, Envelope
from delivery.logging import get_logger
from delivery.messaging.publishing import Publishing
from delivery.messaging.topology import (
    DEAD_LETTER_EXCHANGE,
    HEADER_FAILED_AT,
    HEADER_LAST_ERROR,
    HEADER_ORIGINAL_ROUTE,
    HEADER_REQUEST_ID,
    HEADER_RETRY_COUNT,
    RETRY_DELAYS_MS,
    retry_queue,
)
from delivery.metrics import MESSAGE_HANDLE_DURATION, MESSAGES_CONSUMED
from delivery.request_context import bind_request_id

log = get_logger(__name__)
tracer = trace.get_tracer("delivery.messaging")


class DuplicateMessageError(Exception):
    """Raised by a handler when the message was already processed earlier."""

    def __init__(self) -> None:
        super().__init__("message already processed")


class PermanentError(Exception):
    """Raised by a handler when retrying cannot help, so the message goes straight to the DLQ."""


@dataclass(frozen=True)
class IncomingMessage:
    """A validated message handed to a handler."""

    envelope: Envelope
    # 0 on first delivery, growing with every retry.
    attempt: int


type MessageHandler = Callable[[IncomingMessage], Awaitable[None]]


@dataclass(frozen=True)
class ConsumerSpec:
    """A queue, the routing keys it listens to, and the function that handles its messages."""

    queue: str
    bindings: list[str]
    handler: MessageHandler
    prefetch: int = 16


class Broker(Protocol):
    """What message handling needs from the RabbitMQ client."""

    validator: ContractValidator

    async def publish(self, p: Publishing) -> None:
        """Publishes `p` or raises."""
        ...


class Outcome(StrEnum):
    """What happened to a message; used as the `outcome` metric label."""

    SUCCESS = "success"
    DUPLICATE = "duplicate"
    RETRY = "retry"
    DEAD_LETTER = "dead_letter"
    INVALID = "invalid"


def failure_outcome(error: BaseException, attempt: int) -> Outcome:
    """Whether a failed message should be retried or parked in the dead-letter queue."""
    if isinstance(error, DuplicateMessageError):
        return Outcome.DUPLICATE
    if isinstance(error, PermanentError) or attempt >= len(RETRY_DELAYS_MS):
        return Outcome.DEAD_LETTER
    return Outcome.RETRY


def retry_count(headers: Mapping[str, Any]) -> int:
    """How many times the message was retried already (0 on first delivery)."""
    value = headers.get(HEADER_RETRY_COUNT, 0)
    try:
        count = int(value)
    except TypeError, ValueError:
        return 0
    return max(count, 0)


def clean_headers(headers: Mapping[str, Any]) -> dict[str, Any]:
    """Drops RabbitMQ's own bookkeeping headers, which grow with every hop."""
    return {
        k: v
        for k, v in headers.items()
        if k != "x-death" and not k.startswith("x-first-death") and not k.startswith("x-last-death")
    }


def retry_headers(
    headers: Mapping[str, Any], route: str, attempt: int, error: BaseException
) -> dict[str, Any]:
    """Headers for the copy sent to the retry queue of `attempt`."""
    out = clean_headers(headers)
    out[HEADER_RETRY_COUNT] = attempt
    out[HEADER_ORIGINAL_ROUTE] = route
    out[HEADER_LAST_ERROR] = str(error)[:500]
    return out


def dead_letter_headers(
    headers: Mapping[str, Any], route: str, error: BaseException, now: datetime
) -> dict[str, Any]:
    """Headers for the copy parked in the dead-letter queue."""
    out = clean_headers(headers)
    out[HEADER_ORIGINAL_ROUTE] = route
    out[HEADER_LAST_ERROR] = str(error)[:500]
    out[HEADER_FAILED_AT] = now.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    return out


def _string_headers(headers: Mapping[str, Any]) -> dict[str, str]:
    return {k: v for k, v in headers.items() if isinstance(v, str)}


async def handle_message(broker: Broker, spec: ConsumerSpec, message: AbstractIncomingMessage) -> None:
    """Validates and handles one delivery from RabbitMQ, then acks, retries or dead-letters it."""
    headers: dict[str, Any] = dict(message.headers or {})
    original = headers.get(HEADER_ORIGINAL_ROUTE)
    route = original if isinstance(original, str) else (message.routing_key or "")
    request_id = headers.get(HEADER_REQUEST_ID)

    # Continue the trace of whoever published the message.
    parent = propagate.extract(_string_headers(headers))
    with (
        bind_request_id(request_id if isinstance(request_id, str) else None),
        tracer.start_as_current_span(
            f"process {route}",
            context=parent,
            kind=SpanKind.CONSUMER,
            attributes={
                "messaging.system": "rabbitmq",
                "messaging.destination.name": spec.queue,
                "messaging.rabbitmq.destination.routing_key": route,
                "messaging.message.id": message.message_id or "",
            },
        ) as span,
    ):
        started = time.perf_counter()
        try:
            await _process(broker, spec, message, headers, route, span)
        finally:
            MESSAGE_HANDLE_DURATION.labels(route).observe(time.perf_counter() - started)


async def _process(
    broker: Broker,
    spec: ConsumerSpec,
    message: AbstractIncomingMessage,
    headers: dict[str, Any],
    route: str,
    span: trace.Span,
) -> None:
    try:
        envelope = broker.validator.validate(message.body)
    except ContractError as exc:
        # A message that breaks its contract will never succeed; park it.
        log.error("invalid message", routing_key=route, error=str(exc))
        span.set_status(Status(StatusCode.ERROR, "invalid message"))
        await _move(broker, message, _dead_letter(spec, message, headers, route, exc))
        MESSAGES_CONSUMED.labels(route, Outcome.INVALID).inc()
        return

    attempt = retry_count(headers)
    try:
        await spec.handler(IncomingMessage(envelope=envelope, attempt=attempt))
    except Exception as exc:  # noqa: BLE001 - every handler failure is routed below, never lost
        outcome = failure_outcome(exc, attempt)
        if outcome is Outcome.DUPLICATE:
            await message.ack()
            log.info("duplicate message skipped", routing_key=route, message_id=envelope.id)
        elif outcome is Outcome.DEAD_LETTER:
            span.record_exception(exc)
            span.set_status(Status(StatusCode.ERROR, str(exc)))
            log.error(
                "message failed for good, moving to dead-letter queue",
                routing_key=route,
                message_id=envelope.id,
                attempt=attempt,
                error=str(exc),
            )
            await _move(broker, message, _dead_letter(spec, message, headers, route, exc))
        else:
            span.record_exception(exc)
            log.warning(
                "message failed, will retry",
                routing_key=route,
                message_id=envelope.id,
                attempt=attempt + 1,
                in_ms=RETRY_DELAYS_MS[attempt],
                error=str(exc),
            )
            await _move(
                broker,
                message,
                Publishing(
                    exchange="",
                    routing_key=retry_queue(spec.queue, attempt + 1),
                    message_id=message.message_id or envelope.id,
                    type=message.type or envelope.type,
                    body=message.body,
                    headers=retry_headers(headers, route, attempt + 1, exc),
                ),
            )
        MESSAGES_CONSUMED.labels(route, outcome).inc()
        return

    await message.ack()
    MESSAGES_CONSUMED.labels(route, Outcome.SUCCESS).inc()


def _dead_letter(
    spec: ConsumerSpec,
    message: AbstractIncomingMessage,
    headers: dict[str, Any],
    route: str,
    error: BaseException,
) -> Publishing:
    return Publishing(
        exchange=DEAD_LETTER_EXCHANGE,
        routing_key=spec.queue,
        message_id=message.message_id or "",
        type=message.type or "",
        body=message.body,
        headers=dead_letter_headers(headers, route, error, datetime.now(UTC)),
    )


async def _move(broker: Broker, message: AbstractIncomingMessage, target: Publishing) -> None:
    """Publishes a copy elsewhere, then acks the original; on failure, requeues it so nothing is lost."""
    try:
        await broker.publish(target)
    except Exception as exc:  # noqa: BLE001 - any publish failure means: keep the original
        log.error("could not move message, requeueing", error=str(exc))
        await message.nack(requeue=True)
        return
    await message.ack()
