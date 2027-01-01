"""Reactions to messages from other services, on the `delivery.events` queue.

Every handler is idempotent (the inbox drops repeats) and tolerates messages that arrive
out of order: news about an order whose delivery does not exist yet is remembered and
applied when the delivery is created.
"""

import uuid
from uuid import UUID

from pydantic import ValidationError
from redis.exceptions import RedisError
from sqlalchemy.ext.asyncio import AsyncSession

from delivery import events
from delivery import repositories as repo
from delivery.clock import utcnow
from delivery.db import SessionFactory
from delivery.locations import LocationStore
from delivery.logging import get_logger
from delivery.messages import AssignmentRequested, OrderCancelled, OrderReady
from delivery.messaging.consumer import ConsumerSpec, IncomingMessage, PermanentError
from delivery.messaging.inbox import handle_once
from delivery.models import ACTIVE_STATUSES, FINAL_STATUSES, CourierStatus, DeliveryStatus

log = get_logger(__name__)

QUEUE = "delivery.events"
# Name used in the inbox table for this queue's handlers.
INBOX_CONSUMER = "delivery.events"
BINDINGS = [
    f"{events.ASSIGNMENT_REQUESTED}.v1",
    f"{events.ORDER_READY}.v1",
    f"{events.ORDER_CANCELLED}.v1",
]


class EventHandlers:
    """Handles the commands and events the delivery service listens to."""

    def __init__(self, sessions: SessionFactory, locations: LocationStore) -> None:
        self._sessions = sessions
        self._locations = locations

    def consumer(self, queue: str = QUEUE) -> ConsumerSpec:
        """The queue spec to register with the RabbitMQ client."""
        return ConsumerSpec(queue=queue, bindings=list(BINDINGS), handler=self.handle)

    async def handle(self, message: IncomingMessage) -> None:
        """Routes a message to its handler."""
        envelope = message.envelope
        try:
            match envelope.type:
                case events.ASSIGNMENT_REQUESTED:
                    await self._assignment_requested(
                        message, AssignmentRequested.model_validate(envelope.data)
                    )
                case events.ORDER_READY:
                    await self._order_ready(message, OrderReady.model_validate(envelope.data))
                case events.ORDER_CANCELLED:
                    await self._order_cancelled(message, OrderCancelled.model_validate(envelope.data))
                case other:
                    raise PermanentError(f"no handler for {other}")
        except ValidationError as exc:
            # The schema check passed, so this can only be a bug; retrying will not help.
            raise PermanentError(f"cannot read {envelope.type}: {exc}") from exc

    async def _assignment_requested(self, message: IncomingMessage, data: AssignmentRequested) -> None:
        async def apply(session: AsyncSession) -> None:
            now = utcnow()
            early = await repo.take_signal(session, data.order_id)
            cancelled = early is not None and early.cancelled
            created = await repo.insert_delivery(
                session,
                {
                    "id": uuid.uuid7(),
                    "order_id": data.order_id,
                    "customer_id": data.customer_id,
                    "restaurant_id": data.restaurant_id,
                    "restaurant_name": data.restaurant_name,
                    "pickup_line": data.pickup.line,
                    "pickup_notes": data.pickup.notes,
                    "pickup_lat": data.pickup.location.lat,
                    "pickup_lng": data.pickup.location.lng,
                    "dropoff_line": data.dropoff.line,
                    "dropoff_notes": data.dropoff.notes,
                    "dropoff_lat": data.dropoff.location.lat,
                    "dropoff_lng": data.dropoff.location.lng,
                    "ready_by": data.ready_by,
                    "food_ready": early is not None and early.food_ready,
                    "status": DeliveryStatus.CANCELLED if cancelled else DeliveryStatus.SEARCHING,
                    "search_started_at": now,
                    "closed_at": now if cancelled else None,
                },
            )
            if created is None:
                # A second request for the same order (e.g. re-sent by the order service).
                log.info("delivery already exists for order", order_id=str(data.order_id))
            else:
                log.info(
                    "delivery created, searching for a courier",
                    order_id=str(data.order_id),
                    delivery_id=str(created.id),
                    status=created.status,
                )

        await handle_once(self._sessions, INBOX_CONSUMER, message, apply)

    async def _order_ready(self, message: IncomingMessage, data: OrderReady) -> None:
        async def apply(session: AsyncSession) -> None:
            delivery = await repo.get_delivery_by_order(session, data.order_id, lock=True)
            if delivery is None:
                await repo.record_signal(session, data.order_id, food_ready=True)
                log.info("order ready before its delivery exists; remembered", order_id=str(data.order_id))
                return
            delivery.food_ready = True

        await handle_once(self._sessions, INBOX_CONSUMER, message, apply)

    async def _order_cancelled(self, message: IncomingMessage, data: OrderCancelled) -> None:
        freed: list[UUID] = []

        async def apply(session: AsyncSession) -> None:
            delivery = await repo.get_delivery_by_order(session, data.order_id, lock=True)
            if delivery is None:
                # Most cancellations happen before a courier was ever requested. Remember
                # it anyway, in case the assignment request is still on its way.
                await repo.record_signal(session, data.order_id, cancelled=True)
                return
            if delivery.status in FINAL_STATUSES:
                return
            if delivery.status in ACTIVE_STATUSES and delivery.courier_id is not None:
                courier = await repo.get_courier(session, delivery.courier_id, lock=True)
                if courier is not None and courier.status == CourierStatus.BUSY:
                    courier.status = CourierStatus.AVAILABLE
                    freed.append(courier.user_id)
            delivery.status = DeliveryStatus.CANCELLED
            delivery.closed_at = utcnow()
            delivery.offered_courier_id = None
            delivery.offer_expires_at = None
            log.info("delivery cancelled", order_id=str(data.order_id), reason=data.reason)

        await handle_once(self._sessions, INBOX_CONSUMER, message, apply)
        for courier_id in freed:
            try:
                await self._locations.set_available(courier_id, True)
            except RedisError as exc:
                # The courier's next location update puts them back in the pool anyway.
                log.warning("could not return courier to pool", courier_id=str(courier_id), error=str(exc))
