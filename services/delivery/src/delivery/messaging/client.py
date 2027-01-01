"""One RabbitMQ connection that publishes with confirms and runs the service's consumers.

The first connection is retried with backoff so the service can start before the
broker is up. After that aio-pika's robust connection reconnects by itself and
restores every queue, binding and consumer. Publishing while disconnected raises;
the outbox relay simply tries again later.
"""

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime

import aio_pika
from aio_pika.abc import (
    AbstractExchange,
    AbstractIncomingMessage,
    AbstractQueue,
    AbstractRobustConnection,
    DeliveryMode,
)
from aio_pika.exceptions import PublishError

from delivery.contracts import ContractValidator
from delivery.logging import get_logger
from delivery.messaging.consumer import ConsumerSpec, handle_message
from delivery.messaging.publishing import NotConnectedError, Publishing, UnroutableError
from delivery.messaging.topology import (
    DEAD_LETTER_EXCHANGE,
    EVENTS_EXCHANGE,
    declare_exchanges,
    declare_queue,
)

log = get_logger(__name__)

PUBLISH_TIMEOUT_SECONDS = 5.0


class RabbitClient:
    """Connects to RabbitMQ, publishes persistent messages with confirms, and consumes queues."""

    def __init__(self, url: str, name: str, validator: ContractValidator) -> None:
        self._url = url
        self._name = name
        self.validator = validator
        self._consumers: list[ConsumerSpec] = []
        self._connection: AbstractRobustConnection | None = None
        self._exchanges: dict[str, AbstractExchange] = {}
        self._queues: list[tuple[AbstractQueue, str]] = []
        self._in_flight: set[asyncio.Task[None]] = set()
        self._connect_task: asyncio.Task[None] | None = None
        self._ready = asyncio.Event()
        self._closing = False

    def add_consumer(self, spec: ConsumerSpec) -> None:
        """Registers a consumer to start once connected. Call before `start`."""
        self._consumers.append(spec)

    async def start(self) -> None:
        """Starts connecting in the background; does not wait for the broker."""
        self._connect_task = asyncio.create_task(self._connect_with_backoff(), name="rabbitmq-connect")

    async def wait_ready(self, within_seconds: float) -> None:
        """Waits until connected and every consumer runs (used by tests)."""
        await asyncio.wait_for(self._ready.wait(), within_seconds)

    async def _connect_with_backoff(self) -> None:
        delay = 0.5
        while not self._closing:
            try:
                await self._connect()
            except Exception as exc:  # noqa: BLE001 - any failure here means: wait and try again
                log.warning("rabbitmq not reachable, retrying", error=str(exc), in_seconds=delay)
                await self._discard_connection()
                await asyncio.sleep(delay)
                delay = min(delay * 2, 10.0)
            else:
                return

    async def _connect(self) -> None:
        connection = await aio_pika.connect_robust(
            self._url,
            client_properties={"connection_name": self._name},
            reconnect_interval=2,
        )
        self._connection = connection
        connection.reconnect_callbacks.add(lambda *_: log.info("reconnected to rabbitmq"))
        connection.close_callbacks.add(lambda *_: log.warning("rabbitmq connection closed"))

        # on_return_raises turns a returned (unroutable) mandatory message into an error.
        publish_channel = await connection.channel(publisher_confirms=True, on_return_raises=True)
        events, dlx = await declare_exchanges(publish_channel)
        self._exchanges = {
            "": publish_channel.default_exchange,
            EVENTS_EXCHANGE: events,
            DEAD_LETTER_EXCHANGE: dlx,
        }

        # Each consumer gets its own channel so a slow queue never blocks another.
        for spec in self._consumers:
            channel = await connection.channel()
            await channel.set_qos(prefetch_count=spec.prefetch)
            await declare_queue(channel, spec.queue, spec.bindings)
            queue = await channel.get_queue(spec.queue)
            tag = await queue.consume(self._dispatcher(spec))
            self._queues.append((queue, tag))

        # Only report ready once every queue exists and is bound, so nothing published
        # right after startup can be dropped for lack of a queue.
        self._ready.set()
        log.info("connected to rabbitmq", consumers=len(self._consumers))

    def _dispatcher(self, spec: ConsumerSpec) -> Callable[[AbstractIncomingMessage], Awaitable[None]]:
        # Handle each message in its own task (up to the prefetch limit) and remember it,
        # so shutdown can wait for running handlers.
        async def on_message(message: AbstractIncomingMessage) -> None:
            task = asyncio.create_task(handle_message(self, spec, message))
            self._in_flight.add(task)
            task.add_done_callback(self._in_flight.discard)

        return on_message

    async def _discard_connection(self) -> None:
        if self._connection is not None:
            try:
                await self._connection.close()
            except Exception as exc:  # noqa: BLE001 - closing a half-open connection may fail; nothing to do
                log.debug("closing failed connection", error=str(exc))
        self._connection = None
        self._exchanges = {}
        self._queues = []

    def is_connected(self) -> bool:
        """Whether a working connection exists right now."""
        conn = self._connection
        return conn is not None and not conn.is_closed and conn.connected.is_set() and self._ready.is_set()

    async def check(self) -> None:
        """Raises when not connected; used by the readiness probe."""
        if not self.is_connected():
            raise NotConnectedError("not connected to rabbitmq")

    async def publish(self, p: Publishing) -> None:
        """Sends a persistent message and returns once the broker has confirmed it.

        Raises UnroutableError when a mandatory message reaches no queue, so the outbox
        keeps the event and tries again instead of losing it.
        """
        exchange = self._exchanges.get(p.exchange)
        if exchange is None or not self.is_connected():
            raise NotConnectedError("not connected to rabbitmq")
        message = aio_pika.Message(
            p.body,
            headers=p.headers,
            content_type="application/json",
            delivery_mode=DeliveryMode.PERSISTENT,
            message_id=p.message_id,
            type=p.type,
            timestamp=datetime.now(UTC),
        )
        # With publisher confirms on, publish() waits for the broker's ack and raises on a nack.
        try:
            await exchange.publish(
                message, routing_key=p.routing_key, mandatory=p.mandatory, timeout=PUBLISH_TIMEOUT_SECONDS
            )
        except PublishError as exc:
            raise UnroutableError(f"unroutable: no queue is bound for {p.routing_key!r}") from exc

    async def close(self, grace_seconds: float = 10.0) -> None:
        """Stops consuming, lets running handlers finish so their acks land, then disconnects."""
        self._closing = True
        if self._connect_task is not None and not self._connect_task.done():
            self._connect_task.cancel()
        for queue, tag in self._queues:
            try:
                await queue.cancel(tag)
            except Exception as exc:  # noqa: BLE001 - the channel may already be gone
                log.debug("cancel consumer failed", error=str(exc))
        if self._in_flight:
            await asyncio.wait(set(self._in_flight), timeout=grace_seconds)
        await self._discard_connection()
