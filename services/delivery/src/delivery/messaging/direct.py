"""Publishing without the outbox, for disposable high-frequency events.

`delivery.location_updated` is sent every couple of seconds per courier and is useless a
moment later, so it skips the outbox: losing one is harmless, and storing thousands of
rows would only slow the database down.
"""

import json
from typing import Any

from opentelemetry import trace
from opentelemetry.trace import SpanKind

from delivery.contracts import ContractValidator, routing_key
from delivery.messaging.outbox import build_envelope, trace_headers
from delivery.messaging.publishing import Publisher, Publishing
from delivery.messaging.topology import EVENTS_EXCHANGE
from delivery.metrics import MESSAGES_PUBLISHED

tracer = trace.get_tracer("delivery.messaging")


class DirectPublisher:
    """Validates an event, wraps it in the envelope and publishes it right away."""

    def __init__(self, source: str, validator: ContractValidator, publisher: Publisher) -> None:
        self._source = source
        self._validator = validator
        self._publisher = publisher

    async def publish(
        self, event_type: str, data: dict[str, Any], correlation_id: str | None = None, version: int = 1
    ) -> None:
        """Publishes the event now; raises if it breaks its contract or the broker is unreachable."""
        self._validator.validate_data(event_type, version, data)
        envelope = build_envelope(self._source, event_type, data, correlation_id, version)
        key = routing_key(event_type, version)
        with tracer.start_as_current_span(
            f"publish {key}",
            kind=SpanKind.PRODUCER,
            attributes={
                "messaging.system": "rabbitmq",
                "messaging.destination.name": EVENTS_EXCHANGE,
                "messaging.rabbitmq.destination.routing_key": key,
                "messaging.message.id": envelope["id"],
            },
        ):
            await self._publisher.publish(
                Publishing(
                    exchange=EVENTS_EXCHANGE,
                    routing_key=key,
                    message_id=envelope["id"],
                    type=event_type,
                    body=json.dumps(envelope, separators=(",", ":"), ensure_ascii=False).encode(),
                    headers=dict(trace_headers()),
                    # Disposable: if nobody listens right now, dropping it is fine.
                    mandatory=False,
                )
            )
        MESSAGES_PUBLISHED.labels(key).inc()
