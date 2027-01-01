"""Read-only views for customers following their order and admins watching the fleet."""

from collections.abc import Sequence
from dataclasses import dataclass
from uuid import UUID

from redis.exceptions import RedisError
from sqlalchemy import select

from delivery import repositories as repo
from delivery.auth import AuthUser
from delivery.clock import utcnow
from delivery.db import SessionFactory, transaction
from delivery.errors import AppError
from delivery.eta import Vehicle, eta_seconds
from delivery.locations import LocationStore, Position
from delivery.logging import get_logger
from delivery.models import ACTIVE_STATUSES, Courier, Delivery
from delivery.services.couriers import leg_of

log = get_logger(__name__)


@dataclass(frozen=True)
class OrderDelivery:
    """What the customer's tracking screen shows."""

    delivery: Delivery
    courier: Courier | None
    courier_position: Position | None
    eta_seconds: int | None


@dataclass(frozen=True)
class FleetEntry:
    """One courier on the admin map."""

    courier: Courier
    position: Position | None
    active_delivery_id: UUID | None


class TrackingService:
    """Delivery status for an order's customer, and the courier fleet for admins."""

    def __init__(self, sessions: SessionFactory, locations: LocationStore) -> None:
        self._sessions = sessions
        self._locations = locations

    async def for_order(self, user: AuthUser, order_id: UUID) -> OrderDelivery:
        """The delivery of an order, visible to that order's customer and to admins."""
        now = utcnow()
        async with transaction(self._sessions) as session:
            delivery = await repo.get_delivery_by_order(session, order_id)
            # Someone else's order gets the same answer as a missing one, so nobody
            # can find out which order ids exist.
            if delivery is None or (user.role != "admin" and delivery.customer_id != user.id):
                raise AppError.not_found("Delivery")
            courier = await repo.get_courier(session, delivery.courier_id) if delivery.courier_id else None

        # The courier's live position is shared only while they carry this order.
        position = None
        if courier is not None and delivery.status in ACTIVE_STATUSES:
            position = await self._live_position(courier.user_id)

        eta: int | None = None
        if courier is not None and position is not None and delivery.status in ACTIVE_STATUSES:
            eta = eta_seconds(now, position.point, Vehicle(courier.vehicle), leg_of(delivery))
        elif delivery.estimated_delivery_at is not None and delivery.status in ACTIVE_STATUSES:
            eta = max(0, round((delivery.estimated_delivery_at - now).total_seconds()))
        return OrderDelivery(delivery=delivery, courier=courier, courier_position=position, eta_seconds=eta)

    async def fleet(self, status: str | None, page: int, page_size: int) -> tuple[Sequence[FleetEntry], int]:
        """A page of couriers with their status, last position and current delivery."""
        async with transaction(self._sessions) as session:
            couriers, total = await repo.list_couriers(session, status, page, page_size)
            ids = [c.user_id for c in couriers]
            active_rows = (
                await session.execute(
                    select(Delivery.courier_id, Delivery.id).where(
                        Delivery.courier_id.in_(ids), Delivery.status.in_(ACTIVE_STATUSES)
                    )
                )
            ).all()
        active: dict[UUID | None, UUID] = {row[0]: row[1] for row in active_rows}
        try:
            live = await self._locations.get_many(ids)
        except RedisError as exc:
            log.warning("redis unavailable, using saved positions", error=str(exc))
            live = {}

        entries = []
        for courier in couriers:
            position = live.get(courier.user_id)
            saved = courier.last_position
            if position is None and saved is not None and courier.last_seen_at is not None:
                position = Position(saved, courier.last_heading, courier.last_seen_at)
            entries.append(FleetEntry(courier, position, active.get(courier.user_id)))
        return entries, total

    async def _live_position(self, courier_id: UUID) -> Position | None:
        try:
            return await self._locations.get(courier_id)
        except RedisError as exc:
            log.warning("redis unavailable, no live position", error=str(exc))
            return None
