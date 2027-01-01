"""RabbitMQ names and queue layout shared by every service, whatever its language.

Same layout as `packages/go-kit/messaging` and `packages/node-kit/src/messaging`.
"""

from typing import Any

from aio_pika.abc import AbstractChannel, AbstractExchange, ExchangeType

# The topic exchange all events and commands go through.
EVENTS_EXCHANGE = "dashly.events"
# Receives messages that failed every retry.
DEAD_LETTER_EXCHANGE = "dashly.dlx"

HEADER_RETRY_COUNT = "x-retry-count"
HEADER_LAST_ERROR = "x-last-error"
HEADER_ORIGINAL_ROUTE = "x-original-routing-key"
HEADER_FAILED_AT = "x-failed-at"
HEADER_REQUEST_ID = "x-request-id"

# Waits before each new attempt, in milliseconds. After the last one the message goes
# to the dead-letter queue for a human to inspect and replay.
RETRY_DELAYS_MS: tuple[int, ...] = (1_000, 5_000, 30_000)


def retry_queue(queue: str, attempt: int) -> str:
    """Name of the delay queue for the given attempt (1-based)."""
    return f"{queue}.retry.{attempt}"


def dead_letter_queue(queue: str) -> str:
    """Where a queue's failed messages end up."""
    return f"{queue}.dlq"


async def declare_exchanges(channel: AbstractChannel) -> tuple[AbstractExchange, AbstractExchange]:
    """Creates the shared exchanges (idempotent) and returns (events, dead-letter)."""
    events = await channel.declare_exchange(EVENTS_EXCHANGE, ExchangeType.TOPIC, durable=True)
    dlx = await channel.declare_exchange(DEAD_LETTER_EXCHANGE, ExchangeType.DIRECT, durable=True)
    return events, dlx


async def declare_queue(channel: AbstractChannel, queue: str, bindings: list[str]) -> None:
    """Creates a service queue, its retry delay queues and its dead-letter queue, and binds it.

    A failed message is re-published to `<queue>.retry.N`. That queue has no consumer;
    when the message's TTL runs out RabbitMQ dead-letters it back into the main queue
    through the default exchange. That gives delayed retries without any plugin.
    """
    events, dlx = await declare_exchanges(channel)
    main_args: dict[str, Any] = {
        "x-queue-type": "quorum",
        "x-dead-letter-exchange": DEAD_LETTER_EXCHANGE,
        "x-dead-letter-routing-key": queue,
    }
    main = await channel.declare_queue(queue, durable=True, arguments=main_args)

    dlq = await channel.declare_queue(
        dead_letter_queue(queue), durable=True, arguments={"x-queue-type": "quorum"}
    )
    await dlq.bind(dlx, routing_key=queue)

    for attempt, delay in enumerate(RETRY_DELAYS_MS, start=1):
        await channel.declare_queue(
            retry_queue(queue, attempt),
            durable=True,
            arguments={
                "x-queue-type": "quorum",
                "x-message-ttl": delay,
                "x-dead-letter-exchange": "",
                "x-dead-letter-routing-key": queue,
            },
        )

    for key in bindings:
        await main.bind(events, routing_key=key)
