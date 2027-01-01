"""The dispatcher: a background loop that offers waiting deliveries to couriers.

About once a second it looks at every delivery that is searching, or whose offer ran
out, and applies the matching rules: offer it to the nearest free courier, move on
when an offer expires, or give up after too many offers or too long a search.

Each delivery is handled in its own short transaction and locked with
`FOR UPDATE SKIP LOCKED`, so several replicas can run the dispatcher side by side
without handling the same delivery twice.
"""

import asyncio
import contextlib
from datetime import datetime, timedelta
from uuid import UUID

from redis.exceptions import RedisError
from sqlalchemy import delete, func, update
from sqlalchemy.ext.asyncio import AsyncSession

from delivery import events, metrics
from delivery import repositories as repo
from delivery.clock import utcnow
from delivery.db import SessionFactory, transaction
from delivery.lifecycle import release_offer
from delivery.locations import LocationStore
from delivery.logging import get_logger
from delivery.matching import (
    MatchingRules,
    SearchState,
    Step,
    choose_courier,
    next_step,
    offer_expiry,
    rank_candidates,
)
from delivery.messaging.outbox import OutboxWriter
from delivery.models import Courier, CourierStatus, Delivery, DeliveryStatus, PendingOrderSignal

log = get_logger(__name__)

# Couriers marked available who have sent nothing for this long are set offline.
SILENT_COURIER_TIMEOUT = timedelta(minutes=15)


def search_state(delivery: Delivery) -> SearchState:
    """The fields of a delivery the matching rules look at."""
    return SearchState(
        status=delivery.status,
        offers_made=delivery.offers_made,
        search_started_at=delivery.search_started_at,
        offer_expires_at=delivery.offer_expires_at,
    )


class Dispatcher:
    """Offers deliveries to couriers and expires or fails searches."""

    def __init__(
        self,
        sessions: SessionFactory,
        locations: LocationStore,
        outbox: OutboxWriter,
        rules: MatchingRules,
        interval_seconds: float = 1.0,
        batch_size: int = 50,
    ) -> None:
        self._sessions = sessions
        self._locations = locations
        self._outbox = outbox
        self._rules = rules
        self._interval = interval_seconds
        self._batch_size = batch_size

    async def run(self, stop: asyncio.Event) -> None:
        """Runs ticks until `stop` is set."""
        loop = asyncio.get_running_loop()
        next_housekeeping = loop.time()
        while not stop.is_set():
            try:
                await self.tick()
            except Exception as exc:  # noqa: BLE001 - one bad tick must not stop dispatching
                log.warning("dispatcher tick failed", error=str(exc))
            if loop.time() >= next_housekeeping:
                await self.housekeeping()
                next_housekeeping = loop.time() + 15
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), timeout=self._interval)

    async def tick(self) -> int:
        """Handles every delivery that needs attention now; returns how many were looked at."""
        async with self._sessions() as session:
            ids = await repo.due_delivery_ids(session, utcnow(), self._batch_size)
        for delivery_id in ids:
            try:
                await self.process(delivery_id)
            except Exception as exc:  # noqa: BLE001 - move on to the other deliveries
                log.warning("could not dispatch delivery", delivery_id=str(delivery_id), error=str(exc))
        return len(ids)

    async def process(self, delivery_id: UUID) -> None:
        """Applies the matching rules to one delivery, inside its own transaction."""
        async with transaction(self._sessions) as session:
            now = utcnow()
            delivery = await repo.lock_due_delivery(session, delivery_id, now)
            if delivery is None:
                return  # handled meanwhile, or another replica holds it right now
            step = next_step(search_state(delivery), now, self._rules)
            if step is Step.EXPIRE_OFFER:
                self._expire_offer(delivery)
                step = next_step(search_state(delivery), now, self._rules)
            if step is Step.FAIL:
                await self._fail(session, delivery, now)
            elif step is Step.OFFER:
                await self._offer(session, delivery, now)

    def _expire_offer(self, delivery: Delivery) -> None:
        courier_id = delivery.offered_courier_id
        if courier_id is not None:
            release_offer(delivery, courier_id, declined=False)
        else:
            delivery.status = DeliveryStatus.SEARCHING
        metrics.OFFERS.labels("expired").inc()
        log.info("offer expired", delivery_id=str(delivery.id), courier_id=str(courier_id))

    async def _fail(self, session: AsyncSession, delivery: Delivery, now: datetime) -> None:
        delivery.status = DeliveryStatus.FAILED
        delivery.closed_at = now
        await self._outbox.enqueue(
            session,
            events.NO_COURIER_FOUND,
            events.no_courier_found(delivery),
            correlation_id=str(delivery.order_id),
        )
        metrics.DELIVERIES_FAILED.inc()
        log.warning(
            "no courier found",
            delivery_id=str(delivery.id),
            order_id=str(delivery.order_id),
            offers=delivery.offers_made,
        )

    async def _offer(self, session: AsyncSession, delivery: Delivery, now: datetime) -> None:
        try:
            nearby = await self._locations.nearby(delivery.pickup, self._rules.search_radius_m)
        except RedisError as exc:
            # Without live positions we cannot match; try again on the next tick.
            log.warning("redis unavailable, skipping offer", error=str(exc))
            return
        ranked = rank_candidates(nearby, delivery.skipped_courier_ids, self._rules.search_radius_m)
        free = await repo.lock_free_couriers(session, [c.courier_id for c in ranked])
        chosen = choose_courier(ranked, free)
        if chosen is None:
            return  # nobody free nearby yet; the search continues

        expires_at = offer_expiry(now, self._rules)
        delivery.status = DeliveryStatus.OFFERED
        delivery.offered_courier_id = chosen.courier_id
        delivery.offer_expires_at = expires_at
        delivery.offer_distance_m = round(chosen.distance_m)
        delivery.offers_made += 1
        await self._outbox.enqueue(
            session,
            events.COURIER_OFFERED,
            events.courier_offered(delivery, chosen.courier_id, chosen.distance_m, expires_at),
            correlation_id=str(delivery.order_id),
        )
        log.info(
            "delivery offered",
            delivery_id=str(delivery.id),
            courier_id=str(chosen.courier_id),
            distance_m=round(chosen.distance_m),
            offer=delivery.offers_made,
        )

    async def housekeeping(self) -> None:
        """Sets silent couriers offline, updates the online gauge and drops old early signals."""
        try:
            now = utcnow()
            async with transaction(self._sessions) as session:
                await session.execute(
                    update(Courier)
                    .where(
                        Courier.status == CourierStatus.AVAILABLE,
                        func.coalesce(Courier.last_seen_at, Courier.updated_at)
                        < now - SILENT_COURIER_TIMEOUT,
                    )
                    .values(status=CourierStatus.OFFLINE)
                )
                await session.execute(
                    delete(PendingOrderSignal).where(PendingOrderSignal.updated_at < now - timedelta(days=14))
                )
                metrics.COURIERS_ONLINE.set(await repo.count_online(session))
        except Exception as exc:  # noqa: BLE001 - housekeeping is best effort
            log.warning("dispatcher housekeeping failed", error=str(exc))
