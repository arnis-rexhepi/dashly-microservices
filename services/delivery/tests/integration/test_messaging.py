"""Retry, dead-letter and unroutable behaviour against the real RabbitMQ.

Uses unique queue and routing-key names that no other service listens to, and deletes
them afterwards, so the shared broker is left as it was.
"""

import asyncio
import json
import os
import uuid
from collections.abc import AsyncIterator
from typing import Any

import aio_pika
import pytest
from aio_pika.abc import AbstractChannel
from sqlalchemy import insert, select

from delivery.container import Container
from delivery.contracts import ContractValidator
from delivery.messaging.client import RabbitClient
from delivery.messaging.consumer import ConsumerSpec, IncomingMessage, PermanentError
from delivery.messaging.outbox import OutboxRelay
from delivery.messaging.publishing import Publishing, UnroutableError
from delivery.messaging.topology import EVENTS_EXCHANGE, dead_letter_queue, retry_queue
from delivery.models import OutboxRow
from tests.factories import example
from tests.integration.infra import requires_infra

pytestmark = requires_infra


@pytest.fixture
async def channel() -> AsyncIterator[AbstractChannel]:
    """A plain channel for setting up and inspecting test queues."""
    connection = await aio_pika.connect(os.environ["RABBITMQ_URL"])
    async with connection:
        yield await connection.channel()


@pytest.fixture
def queue_name(channel: AbstractChannel) -> str:
    return f"delivery-test-{uuid.uuid4().hex[:10]}"


async def delete_queues(channel: AbstractChannel, *names: str) -> None:
    for name in names:
        await channel.queue_delete(name)


def order_ready_message() -> bytes:
    doc = example("restaurant.order_ready")
    doc["id"] = str(uuid.uuid4())
    return json.dumps(doc).encode()


async def start_client(validator: ContractValidator, spec: ConsumerSpec | None = None) -> RabbitClient:
    client = RabbitClient(os.environ["RABBITMQ_URL"], "delivery-test", validator)
    if spec is not None:
        client.add_consumer(spec)
    await client.start()
    await client.wait_ready(within_seconds=10)
    return client


async def send_to_queue(client: RabbitClient, queue: str, body: bytes) -> None:
    # Straight into the test queue through the default exchange, as a retried copy would arrive,
    # so the test never touches routing keys other services are bound to.
    await client.publish(
        Publishing(
            exchange="",
            routing_key=queue,
            message_id=str(uuid.uuid4()),
            type="restaurant.order_ready",
            body=body,
            headers={"x-original-routing-key": "restaurant.order_ready.v1"},
        )
    )


async def test_failed_message_comes_back_through_the_retry_queue(
    validator: ContractValidator, channel: AbstractChannel, queue_name: str
) -> None:
    attempts: list[int] = []
    done = asyncio.Event()

    async def flaky(message: IncomingMessage) -> None:
        attempts.append(message.attempt)
        if message.attempt == 0:
            raise RuntimeError("temporary failure")
        done.set()

    client = await start_client(validator, ConsumerSpec(queue=queue_name, bindings=[], handler=flaky))
    try:
        await send_to_queue(client, queue_name, order_ready_message())
        await asyncio.wait_for(done.wait(), timeout=10)
        assert attempts == [0, 1]
    finally:
        await client.close()
        await delete_queues(
            channel,
            queue_name,
            dead_letter_queue(queue_name),
            *(retry_queue(queue_name, n) for n in (1, 2, 3)),
        )


async def test_permanent_failure_and_invalid_message_land_in_the_dead_letter_queue(
    validator: ContractValidator, channel: AbstractChannel, queue_name: str
) -> None:
    async def broken(_: IncomingMessage) -> None:
        raise PermanentError("cannot ever work")

    client = await start_client(validator, ConsumerSpec(queue=queue_name, bindings=[], handler=broken))
    try:
        await send_to_queue(client, queue_name, order_ready_message())
        await send_to_queue(client, queue_name, b'{"not": "an envelope"}')
        dlq = await channel.get_queue(dead_letter_queue(queue_name))
        parked: list[aio_pika.abc.AbstractIncomingMessage] = []
        for _ in range(50):
            got = await dlq.get(no_ack=True, fail=False)
            if got is not None:
                parked.append(got)
            if len(parked) == 2:
                break
            await asyncio.sleep(0.1)
        errors = sorted(str((m.headers or {})["x-last-error"]) for m in parked)
        assert len(parked) == 2
        assert errors[0] == "cannot ever work"
        assert "envelope" in errors[1]
        assert all("x-failed-at" in (m.headers or {}) for m in parked)
        assert all((m.headers or {})["x-original-routing-key"] == "restaurant.order_ready.v1" for m in parked)
    finally:
        await client.close()
        await delete_queues(
            channel,
            queue_name,
            dead_letter_queue(queue_name),
            *(retry_queue(queue_name, n) for n in (1, 2, 3)),
        )


async def insert_outbox_row(c: Container, key: str) -> uuid.UUID:
    row_id = uuid.uuid7()
    payload: dict[str, Any] = {"id": str(row_id), "type": "delivery.test", "data": {}}
    async with c.sessions() as session, session.begin():
        await session.execute(
            insert(OutboxRow).values(id=row_id, routing_key=key, payload=payload, headers={})
        )
    return row_id


async def test_unroutable_event_stays_in_the_outbox_until_a_queue_exists(
    container: Container, validator: ContractValidator, channel: AbstractChannel, queue_name: str
) -> None:
    key = f"{queue_name}.v1"  # a routing key nobody is bound to
    client = await start_client(validator)
    relay = OutboxRelay(container.sessions, client)
    try:
        # Publishing straight to an unbound key fails instead of vanishing.
        with pytest.raises(UnroutableError):
            await client.publish(
                Publishing(exchange=EVENTS_EXCHANGE, routing_key=key, message_id="m", type="t", body=b"{}")
            )

        # The relay keeps the row, counts the attempt and records why.
        row_id = await insert_outbox_row(container, key)
        with pytest.raises(UnroutableError):
            await relay.publish_batch()
        async with container.sessions() as session:
            row = (await session.execute(select(OutboxRow).where(OutboxRow.id == row_id))).scalar_one()
        assert row.published_at is None
        assert row.attempts == 1
        assert row.last_error is not None and "unroutable" in row.last_error

        # Once a queue is bound, the next attempt goes through.
        queue = await channel.declare_queue(queue_name, exclusive=True)  # gone when the test disconnects
        await queue.bind(EVENTS_EXCHANGE, routing_key=key)
        assert await relay.publish_batch() == 1
        async with container.sessions() as session:
            row = (await session.execute(select(OutboxRow).where(OutboxRow.id == row_id))).scalar_one()
        assert row.published_at is not None
        delivered = await queue.get(no_ack=True, timeout=5)
        assert json.loads(delivered.body)["id"] == str(row_id)
    finally:
        await client.close()
        await delete_queues(channel, queue_name)


async def test_live_location_events_may_be_unroutable(validator: ContractValidator, queue_name: str) -> None:
    client = await start_client(validator)
    try:
        # Disposable events are sent without `mandatory`, so nobody listening is not an error.
        await client.publish(
            Publishing(
                exchange=EVENTS_EXCHANGE,
                routing_key=f"{queue_name}.v1",
                message_id="m",
                type="t",
                body=b"{}",
                mandatory=False,
            )
        )
    finally:
        await client.close()
