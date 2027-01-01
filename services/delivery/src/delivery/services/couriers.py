"""What couriers can do: go online, share their position, answer offers, pick up and deliver."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from redis.exceptions import RedisError
from sqlalchemy import update

from delivery import events, metrics
from delivery import repositories as repo
from delivery.auth import AuthUser
from delivery.clock import utcnow
from delivery.db import SessionFactory, transaction
from delivery.errors import AppError
from delivery.eta import Leg, Vehicle, estimated_arrival, eta_seconds
from delivery.geo import GeoPoint, haversine_m
from delivery.lifecycle import check_deliver, check_offer_answer, check_pickup, release_offer
from delivery.locations import LocationStore, Position
from delivery.logging import get_logger
from delivery.messaging.direct import DirectPublisher
from delivery.messaging.outbox import OutboxWriter
from delivery.models import Courier, CourierStatus, Delivery, DeliveryStatus

log = get_logger(__name__)


def leg_of(delivery: Delivery) -> Leg:
    """The parts of a delivery the ETA needs."""
    return Leg(
        pickup=delivery.pickup,
        dropoff=delivery.dropoff,
        ready_by=delivery.ready_by,
        food_ready=delivery.food_ready,
        picked_up=delivery.status == DeliveryStatus.PICKED_UP,
    )


def courier_name(user: AuthUser) -> str:
    """The name to show for a courier; falls back to the e-mail's first part."""
    return user.name.strip() or user.email.split("@", 1)[0] or "Courier"


@dataclass(frozen=True)
class TodayStats:
    """What a courier achieved today (in the city's time zone)."""

    completed: int
    distance_m: int


@dataclass(frozen=True)
class CourierOverview:
    """Everything the courier app shows on its main screen."""

    courier: Courier
    position: Position | None
    offer: Delivery | None
    active: Delivery | None
    active_eta_seconds: int | None
    today: TodayStats


@dataclass(frozen=True)
class DeliveryView:
    """A delivery plus its live ETA for the courier app."""

    delivery: Delivery
    eta_seconds: int | None


class CourierService:
    """Courier actions. Every method checks that the delivery belongs to the caller."""

    def __init__(
        self,
        sessions: SessionFactory,
        locations: LocationStore,
        outbox: OutboxWriter,
        live: DirectPublisher,
        timezone: str,
        publish_interval_ms: int,
        persist_interval_seconds: int,
    ) -> None:
        self._sessions = sessions
        self._locations = locations
        self._outbox = outbox
        self._live = live
        self._tz = ZoneInfo(timezone)
        self._publish_interval_ms = publish_interval_ms
        self._persist_interval_ms = persist_interval_seconds * 1000

    # --- Profile and status -------------------------------------------------------

    async def overview(self, user: AuthUser) -> CourierOverview:
        """The courier's profile, status, open offer, active delivery and today's numbers."""
        now = utcnow()
        async with transaction(self._sessions) as session:
            courier = await repo.ensure_courier(session, user.id, courier_name(user))
            offer = await repo.open_offer_for(session, user.id)
            active = await repo.active_delivery_for(session, user.id)
            done_today = await repo.delivered_since(session, user.id, self._start_of_today(now))
        position = await self._position(courier)
        eta = (
            eta_seconds(now, position.point if position else None, Vehicle(courier.vehicle), leg_of(active))
            if active
            else None
        )
        distance = sum(haversine_m(d.pickup, d.dropoff) for d in done_today)
        return CourierOverview(
            courier=courier,
            position=position,
            offer=offer,
            active=active,
            active_eta_seconds=eta,
            today=TodayStats(completed=len(done_today), distance_m=round(distance)),
        )

    async def set_status(
        self, user: AuthUser, online: bool, location: GeoPoint | None, vehicle: Vehicle | None
    ) -> CourierOverview:
        """Goes online or offline, optionally with a fresh position and a vehicle change."""
        now = utcnow()
        async with transaction(self._sessions) as session:
            await repo.ensure_courier(session, user.id, courier_name(user))
            # Lock the open offer before the courier row: the same order accept uses, so the
            # two can never deadlock.
            offer = await repo.open_offer_for(session, user.id, lock=True)
            courier = await repo.get_courier(session, user.id, lock=True)
            if courier is None:  # pragma: no cover - ensure_courier created it above
                raise AppError.not_found("Courier")
            active = await repo.active_delivery_for(session, user.id)

            if vehicle is not None and vehicle != courier.vehicle:
                if active is not None:
                    raise AppError.conflict("active_delivery", "You can't change vehicle during a delivery.")
                courier.vehicle = vehicle.value

            if online:
                courier.status = CourierStatus.BUSY if active else CourierStatus.AVAILABLE
            else:
                if active is not None:
                    raise AppError.conflict("active_delivery", "Finish your delivery before going offline.")
                if offer is not None:
                    # Going offline answers an open offer with "no", so the next courier gets it now.
                    release_offer(offer, user.id, declined=True)
                    metrics.OFFERS.labels("declined").inc()
                courier.status = CourierStatus.OFFLINE

            if location is not None:
                courier.last_lat, courier.last_lng, courier.last_seen_at = location.lat, location.lng, now

        available = courier.status == CourierStatus.AVAILABLE
        await self._sync_pool(user.id, available, Position(location, None, now) if location else None)
        log.info("courier status changed", courier_id=str(user.id), status=courier.status)
        return await self.overview(user)

    # --- Live location -------------------------------------------------------------

    async def update_location(self, user: AuthUser, point: GeoPoint, heading: float | None) -> int | None:
        """Stores the courier's position and shares it live; returns the ETA when on a delivery."""
        now = utcnow()
        async with transaction(self._sessions) as session:
            courier = await repo.get_courier(session, user.id)
            if courier is None:
                courier = await repo.ensure_courier(session, user.id, courier_name(user))
            active = (
                await repo.active_delivery_for(session, user.id)
                if courier.status == CourierStatus.BUSY
                else None
            )

        position = Position(point=point, heading=heading, recorded_at=now)
        try:
            await self._locations.save(user.id, position, available=courier.status == CourierStatus.AVAILABLE)
            persist = await self._locations.acquire("persist", user.id, self._persist_interval_ms)
            publish = await self._locations.acquire("publish", user.id, self._publish_interval_ms)
        except RedisError as exc:
            raise AppError.unavailable("Live location is unavailable right now.") from exc

        if persist:
            # Postgres keeps a slower copy, so the last position survives a Redis restart.
            async with transaction(self._sessions) as session:
                await session.execute(
                    update(Courier)
                    .where(Courier.user_id == user.id)
                    .values(last_lat=point.lat, last_lng=point.lng, last_heading=heading, last_seen_at=now)
                )

        eta = eta_seconds(now, point, Vehicle(courier.vehicle), leg_of(active)) if active else None
        if publish:
            try:
                await self._live.publish(
                    events.LOCATION_UPDATED,
                    events.location_updated(user.id, point, heading, now, active, eta),
                    correlation_id=str(active.order_id) if active else None,
                )
            except Exception as exc:  # noqa: BLE001 - a lost live position is harmless; the next one follows
                log.warning("could not publish location", courier_id=str(user.id), error=str(exc))
        return eta

    # --- Offers --------------------------------------------------------------------

    async def accept(self, user: AuthUser, delivery_id: UUID) -> DeliveryView:
        """Takes the offered delivery. A courier holds at most one active delivery."""
        now = utcnow()
        async with transaction(self._sessions) as session:
            delivery = await repo.get_delivery(session, delivery_id, lock=True)
            if delivery is None:
                raise AppError.not_found("Delivery")
            check_offer_answer(delivery, user.id, now)
            courier = await repo.get_courier(session, user.id, lock=True)
            if courier is None:
                raise AppError.forbidden("Open the courier app first to create your profile.")
            if await repo.active_delivery_for(session, user.id) is not None:
                raise AppError.conflict("already_on_delivery", "Finish your current delivery first.")

            position = await self._fresh_position(courier)
            estimate = estimated_arrival(now, position, Vehicle(courier.vehicle), leg_of(delivery))
            delivery.status = DeliveryStatus.ASSIGNED
            delivery.courier_id = user.id
            delivery.assigned_at = now
            delivery.offered_courier_id = None
            delivery.offer_expires_at = None
            delivery.estimated_delivery_at = estimate
            courier.status = CourierStatus.BUSY
            await self._outbox.enqueue(
                session,
                events.COURIER_ASSIGNED,
                events.courier_assigned(delivery, courier, estimate),
                correlation_id=str(delivery.order_id),
            )

        metrics.OFFERS.labels("accepted").inc()
        metrics.ASSIGNMENT_SECONDS.observe((now - delivery.search_started_at).total_seconds())
        await self._sync_pool(user.id, available=False)
        log.info("courier accepted delivery", courier_id=str(user.id), delivery_id=str(delivery.id))
        return DeliveryView(delivery, round((estimate - now).total_seconds()))

    async def decline(self, user: AuthUser, delivery_id: UUID) -> None:
        """Says no to an offer; the dispatcher moves on to the next nearest courier."""
        now = utcnow()
        async with transaction(self._sessions) as session:
            delivery = await repo.get_delivery(session, delivery_id, lock=True)
            if delivery is None:
                raise AppError.not_found("Delivery")
            check_offer_answer(delivery, user.id, now)
            release_offer(delivery, user.id, declined=True)
        metrics.OFFERS.labels("declined").inc()
        log.info("courier declined delivery", courier_id=str(user.id), delivery_id=str(delivery_id))

    # --- On the road -----------------------------------------------------------------

    async def pickup(self, user: AuthUser, delivery_id: UUID) -> DeliveryView:
        """Marks the food as collected. Only possible once the restaurant marked it ready."""
        now = utcnow()
        async with transaction(self._sessions) as session:
            delivery = await repo.get_delivery(session, delivery_id, lock=True)
            if delivery is None:
                raise AppError.not_found("Delivery")
            check_pickup(delivery, user.id)
            courier = await repo.get_courier(session, user.id)
            if courier is None:  # pragma: no cover - an assigned courier always has a profile
                raise AppError.not_found("Courier")
            delivery.status = DeliveryStatus.PICKED_UP
            delivery.picked_up_at = now
            position = await self._fresh_position(courier)
            estimate = estimated_arrival(now, position, Vehicle(courier.vehicle), leg_of(delivery))
            delivery.estimated_delivery_at = estimate
            await self._outbox.enqueue(
                session,
                events.PICKED_UP,
                events.picked_up(delivery, user.id, estimate),
                correlation_id=str(delivery.order_id),
            )
        log.info("courier picked up order", courier_id=str(user.id), delivery_id=str(delivery_id))
        return DeliveryView(delivery, round((estimate - now).total_seconds()))

    async def deliver(self, user: AuthUser, delivery_id: UUID) -> DeliveryView:
        """Marks the food as handed over; the courier is free for the next job."""
        now = utcnow()
        async with transaction(self._sessions) as session:
            delivery = await repo.get_delivery(session, delivery_id, lock=True)
            if delivery is None:
                raise AppError.not_found("Delivery")
            check_deliver(delivery, user.id)
            courier = await repo.get_courier(session, user.id, lock=True)
            if courier is None:  # pragma: no cover - an assigned courier always has a profile
                raise AppError.not_found("Courier")
            delivery.status = DeliveryStatus.DELIVERED
            delivery.delivered_at = now
            delivery.closed_at = now
            courier.status = CourierStatus.AVAILABLE
            await self._outbox.enqueue(
                session,
                events.DELIVERED,
                events.delivered(delivery, user.id, now),
                correlation_id=str(delivery.order_id),
            )
        await self._sync_pool(user.id, available=True)
        log.info("courier delivered order", courier_id=str(user.id), delivery_id=str(delivery_id))
        return DeliveryView(delivery, 0)

    async def deliveries(
        self, user: AuthUser, scope: str, page: int, page_size: int
    ) -> tuple[Sequence[DeliveryView], int]:
        """The courier's active delivery, or a page of finished ones."""
        now = utcnow()
        async with transaction(self._sessions) as session:
            if scope == "active":
                courier = await repo.get_courier(session, user.id)
                active = await repo.active_delivery_for(session, user.id)
                if courier is None or active is None:
                    return [], 0
                position = await self._fresh_position(courier)
                eta = eta_seconds(now, position, Vehicle(courier.vehicle), leg_of(active))
                return [DeliveryView(active, eta)], 1
            rows, total = await repo.courier_history(session, user.id, page, page_size)
        return [DeliveryView(d, None) for d in rows], total

    # --- Helpers -----------------------------------------------------------------------

    def _start_of_today(self, now: datetime) -> datetime:
        local = now.astimezone(self._tz)
        return local.replace(hour=0, minute=0, second=0, microsecond=0)

    async def _position(self, courier: Courier) -> Position | None:
        """Live position from Redis, falling back to the last one saved in Postgres."""
        try:
            live = await self._locations.get(courier.user_id)
        except RedisError as exc:
            log.warning("redis unavailable, using saved position", error=str(exc))
            live = None
        if live is not None:
            return live
        saved = courier.last_position
        if saved is None or courier.last_seen_at is None:
            return None
        return Position(saved, courier.last_heading, courier.last_seen_at)

    async def _fresh_position(self, courier: Courier) -> GeoPoint | None:
        position = await self._position(courier)
        if position is None or utcnow() - position.recorded_at > timedelta(minutes=10):
            return None
        return position.point

    async def _sync_pool(self, courier_id: UUID, available: bool, position: Position | None = None) -> None:
        """Mirrors availability into Redis after a commit.

        If Redis is briefly down this is skipped; the courier's next location update
        (every few seconds) puts things right, and the dispatcher re-checks Postgres anyway.
        """
        try:
            if position is not None:
                await self._locations.save(courier_id, position, available=available)
            else:
                await self._locations.set_available(courier_id, available)
        except RedisError as exc:
            log.warning("could not update match pool", courier_id=str(courier_id), error=str(exc))
