"""What an outgoing message looks like, and the interface that sends one."""

from dataclasses import dataclass, field
from typing import Any, Protocol


@dataclass(frozen=True)
class Publishing:
    """One outgoing message."""

    exchange: str
    routing_key: str
    message_id: str
    type: str
    body: bytes
    headers: dict[str, Any] = field(default_factory=dict)
    # Mandatory messages that no queue is bound for come back from the broker, and the
    # publish fails instead of the message silently disappearing.
    mandatory: bool = True


class Publisher(Protocol):
    """Sends one message and returns once the broker confirmed it. RabbitClient implements it."""

    async def publish(self, p: Publishing) -> None:
        """Publishes `p` or raises."""
        ...


class NotConnectedError(ConnectionError):
    """RabbitMQ is not reachable right now."""


class UnroutableError(ConnectionError):
    """The broker returned a mandatory message: no queue is bound for its routing key yet."""
