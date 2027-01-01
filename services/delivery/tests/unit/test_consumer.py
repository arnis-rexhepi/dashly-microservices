"""Ack, retry and dead-letter decisions of the message consumer (no broker needed)."""

import json
from datetime import UTC, datetime
from typing import Any

import pytest

from delivery.contracts import ContractValidator
from delivery.messaging.consumer import (
    ConsumerSpec,
    DuplicateMessageError,
    IncomingMessage,
    Outcome,
    PermanentError,
    clean_headers,
    dead_letter_headers,
    failure_outcome,
    handle_message,
    retry_count,
    retry_headers,
)
from delivery.messaging.publishing import Publishing
from tests.factories import example


class FakeMessage:
    """Just enough of aio-pika's incoming message."""

    def __init__(self, body: bytes, headers: dict[str, Any] | None = None) -> None:
        self.body = body
        self.headers = headers or {}
        self.routing_key = "restaurant.order_ready.v1"
        self.message_id = "00000000-0000-4000-8000-000000000013"
        self.type = "restaurant.order_ready"
        self.acked = False
        self.requeued = False

    async def ack(self) -> None:
        self.acked = True

    async def nack(self, requeue: bool = True) -> None:
        self.requeued = requeue


class FakeBroker:
    def __init__(self, validator: ContractValidator, fail: bool = False) -> None:
        self.validator = validator
        self.published: list[Publishing] = []
        self.fail = fail

    async def publish(self, p: Publishing) -> None:
        if self.fail:
            raise ConnectionError("broker down")
        self.published.append(p)


def spec_with(handler: Any) -> ConsumerSpec:
    return ConsumerSpec(queue="delivery.events", bindings=[], handler=handler)


def valid_body() -> bytes:
    return json.dumps(example("restaurant.order_ready")).encode()


# --- Pure decisions --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("error", "attempt", "expected"),
    [
        (RuntimeError("db down"), 0, Outcome.RETRY),
        (RuntimeError("db down"), 2, Outcome.RETRY),
        (RuntimeError("db down"), 3, Outcome.DEAD_LETTER),
        (PermanentError("bad"), 0, Outcome.DEAD_LETTER),
        (DuplicateMessageError(), 0, Outcome.DUPLICATE),
    ],
)
def test_failure_outcome(error: Exception, attempt: int, expected: Outcome) -> None:
    assert failure_outcome(error, attempt) is expected


@pytest.mark.parametrize(
    ("headers", "expected"),
    [({}, 0), ({"x-retry-count": 2}, 2), ({"x-retry-count": "x"}, 0), ({"x-retry-count": -1}, 0)],
)
def test_retry_count(headers: dict[str, Any], expected: int) -> None:
    assert retry_count(headers) == expected


def test_rabbitmq_bookkeeping_headers_are_dropped() -> None:
    headers = {
        "x-death": [],
        "x-first-death-queue": "q",
        "x-last-death-reason": "expired",
        "traceparent": "t",
    }
    assert clean_headers(headers) == {"traceparent": "t"}


def test_retry_headers_keep_trace_and_route() -> None:
    out = retry_headers({"traceparent": "t", "x-death": []}, "order.cancelled.v1", 2, RuntimeError("x" * 900))
    assert out["x-retry-count"] == 2
    assert out["x-original-routing-key"] == "order.cancelled.v1"
    assert len(out["x-last-error"]) == 500
    assert out["traceparent"] == "t"
    assert "x-death" not in out


def test_dead_letter_headers_record_when_and_why() -> None:
    out = dead_letter_headers(
        {}, "order.cancelled.v1", PermanentError("nope"), datetime(2026, 12, 21, 12, tzinfo=UTC)
    )
    assert out == {
        "x-original-routing-key": "order.cancelled.v1",
        "x-last-error": "nope",
        "x-failed-at": "2026-12-21T12:00:00Z",
    }


# --- Handling a delivery ----------------------------------------------------------------


async def test_success_is_acked(validator: ContractValidator) -> None:
    seen: list[IncomingMessage] = []

    async def handler(message: IncomingMessage) -> None:
        seen.append(message)

    broker, message = FakeBroker(validator), FakeMessage(valid_body())
    await handle_message(broker, spec_with(handler), message)  # type: ignore[arg-type]
    assert message.acked
    assert seen[0].attempt == 0
    assert seen[0].envelope.type == "restaurant.order_ready"
    assert broker.published == []


async def test_invalid_message_goes_straight_to_the_dead_letter_queue(validator: ContractValidator) -> None:
    async def handler(_: IncomingMessage) -> None:
        raise AssertionError("must not be called")

    broker, message = FakeBroker(validator), FakeMessage(b'{"id": 1}')
    await handle_message(broker, spec_with(handler), message)  # type: ignore[arg-type]
    assert message.acked
    [parked] = broker.published
    assert (parked.exchange, parked.routing_key) == ("dashly.dlx", "delivery.events")
    assert "x-failed-at" in parked.headers


async def test_failure_is_retried_through_the_next_delay_queue(validator: ContractValidator) -> None:
    async def handler(_: IncomingMessage) -> None:
        raise RuntimeError("database unavailable")

    broker = FakeBroker(validator)
    message = FakeMessage(
        valid_body(), {"x-retry-count": 1, "x-original-routing-key": "restaurant.order_ready.v1"}
    )
    message.routing_key = "delivery.events"  # how a retried copy comes back in
    await handle_message(broker, spec_with(handler), message)  # type: ignore[arg-type]
    assert message.acked
    [retry] = broker.published
    assert (retry.exchange, retry.routing_key) == ("", "delivery.events.retry.2")
    assert retry.headers["x-retry-count"] == 2
    assert retry.headers["x-original-routing-key"] == "restaurant.order_ready.v1"
    assert retry.body == message.body


async def test_after_three_retries_the_message_is_dead_lettered(validator: ContractValidator) -> None:
    async def handler(_: IncomingMessage) -> None:
        raise RuntimeError("still failing")

    broker, message = FakeBroker(validator), FakeMessage(valid_body(), {"x-retry-count": 3})
    await handle_message(broker, spec_with(handler), message)  # type: ignore[arg-type]
    [parked] = broker.published
    assert parked.exchange == "dashly.dlx"
    assert parked.headers["x-last-error"] == "still failing"


async def test_duplicate_is_acked_without_side_effects(validator: ContractValidator) -> None:
    async def handler(_: IncomingMessage) -> None:
        raise DuplicateMessageError

    broker, message = FakeBroker(validator), FakeMessage(valid_body())
    await handle_message(broker, spec_with(handler), message)  # type: ignore[arg-type]
    assert message.acked
    assert broker.published == []


async def test_message_is_requeued_when_it_cannot_be_moved(validator: ContractValidator) -> None:
    async def handler(_: IncomingMessage) -> None:
        raise RuntimeError("database unavailable")

    broker, message = FakeBroker(validator, fail=True), FakeMessage(valid_body())
    await handle_message(broker, spec_with(handler), message)  # type: ignore[arg-type]
    assert not message.acked
    assert message.requeued
