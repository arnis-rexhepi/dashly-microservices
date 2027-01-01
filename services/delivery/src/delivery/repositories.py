"""Database queries. Business decisions live in the services; this module only reads and writes rows."""

from collections.abc import Collection, Sequence
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from delivery.models import (
    ACTIVE_STATUSES,
    FINAL_STATUSES,
    Courier,
    CourierStatus,
    Delivery,
    DeliveryStatus,
    PendingOrderSignal,
)

# --- Couriers -------------------------------------------------------------------


async def get_courier(session: AsyncSession, user_id: UUID, *, lock: bool = False) -> Courier | None:
    """A courier profile; `lock` holds the row until the transaction ends."""
    query = select(Courier).where(Courier.user_id == user_id)
    if lock:
        query = query.with_for_update()
    return (await session.execute(query)).scalar_one_or_none()


async def ensure_courier(session: AsyncSession, user_id: UUID, name: str) -> Courier:
    """Returns the courier's profile, creating it on first use and keeping the name in sync."""
    courier = await get_courier(session, user_id)
    if courier is not None and courier.name == name:
        return courier
    await session.execute(
        insert(Courier)
        .values(user_id=user_id, name=name)
        .on_conflict_do_update(index_elements=[Courier.user_id], set_={"name": name})
    )
    return (
        await session.execute(
            select(Courier).where(Courier.user_id == user_id).execution_options(populate_existing=True)
        )
    ).scalar_one()


async def lock_free_couriers(session: AsyncSession, courier_ids: Collection[UUID]) -> set[UUID]:
    """Locks and returns the given couriers who are available and have no open offer.

    SKIP LOCKED means a courier being offered something by another dispatcher right now
    is simply left out, so two replicas never offer two deliveries to one courier.
    """
    if not courier_ids:
        return set()
    has_offer = exists().where(
        and_(Delivery.offered_courier_id == Courier.user_id, Delivery.status == DeliveryStatus.OFFERED)
    )
    query = (
        select(Courier.user_id)
        .where(
            Courier.user_id.in_(list(courier_ids)),
            Courier.status == CourierStatus.AVAILABLE,
            ~has_offer,
        )
        .with_for_update(skip_locked=True)
    )
    return set((await session.execute(query)).scalars().all())


async def list_couriers(
    session: AsyncSession, status: str | None, page: int, page_size: int
) -> tuple[Sequence[Courier], int]:
    """A page of couriers ordered by name, with the total count."""
    where = [Courier.status == status] if status else []
    total = await session.scalar(select(func.count()).select_from(Courier).where(*where)) or 0
    rows = (
        await session.execute(
            select(Courier)
            .where(*where)
            .order_by(Courier.name, Courier.user_id)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars()
    return rows.all(), total


async def count_online(session: AsyncSession) -> int:
    """Couriers who are available or on a delivery."""
    return (
        await session.scalar(
            select(func.count()).select_from(Courier).where(Courier.status != CourierStatus.OFFLINE)
        )
        or 0
    )


# --- Deliveries ------------------------------------------------------------------


async def get_delivery(session: AsyncSession, delivery_id: UUID, *, lock: bool = False) -> Delivery | None:
    """A delivery by id; `lock` holds the row until the transaction ends."""
    query = select(Delivery).where(Delivery.id == delivery_id)
    if lock:
        query = query.with_for_update()
    return (await session.execute(query)).scalar_one_or_none()


async def get_delivery_by_order(
    session: AsyncSession, order_id: UUID, *, lock: bool = False
) -> Delivery | None:
    """The delivery of an order, if one was requested."""
    query = select(Delivery).where(Delivery.order_id == order_id)
    if lock:
        query = query.with_for_update()
    return (await session.execute(query)).scalar_one_or_none()


def _due(now: datetime) -> ColumnElement[bool]:
    # Searching deliveries always need work; offered ones only once their offer ran out.
    return or_(
        Delivery.status == DeliveryStatus.SEARCHING,
        and_(Delivery.status == DeliveryStatus.OFFERED, Delivery.offer_expires_at <= now),
    )


async def due_delivery_ids(session: AsyncSession, now: datetime, limit: int) -> list[UUID]:
    """Deliveries the dispatcher should look at, oldest search first."""
    query = select(Delivery.id).where(_due(now)).order_by(Delivery.search_started_at).limit(limit)
    return list((await session.execute(query)).scalars().all())


async def lock_due_delivery(session: AsyncSession, delivery_id: UUID, now: datetime) -> Delivery | None:
    """Locks a delivery for the dispatcher if it still needs work and nobody else holds it."""
    query = select(Delivery).where(Delivery.id == delivery_id, _due(now)).with_for_update(skip_locked=True)
    return (await session.execute(query)).scalar_one_or_none()


async def open_offer_for(session: AsyncSession, courier_id: UUID, *, lock: bool = False) -> Delivery | None:
    """The delivery currently offered to this courier, if any."""
    query = select(Delivery).where(
        Delivery.offered_courier_id == courier_id, Delivery.status == DeliveryStatus.OFFERED
    )
    if lock:
        query = query.with_for_update()
    return (await session.execute(query)).scalar_one_or_none()


async def active_delivery_for(session: AsyncSession, courier_id: UUID) -> Delivery | None:
    """The delivery this courier is on right now, if any."""
    query = select(Delivery).where(Delivery.courier_id == courier_id, Delivery.status.in_(ACTIVE_STATUSES))
    return (await session.execute(query)).scalar_one_or_none()


async def courier_history(
    session: AsyncSession, courier_id: UUID, page: int, page_size: int
) -> tuple[Sequence[Delivery], int]:
    """Finished deliveries of a courier, newest first."""
    where = (Delivery.courier_id == courier_id, Delivery.status.in_(FINAL_STATUSES))
    total = await session.scalar(select(func.count()).select_from(Delivery).where(*where)) or 0
    rows = (
        await session.execute(
            select(Delivery)
            .where(*where)
            .order_by(func.coalesce(Delivery.closed_at, Delivery.updated_at).desc(), Delivery.id)
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars()
    return rows.all(), total


async def delivered_since(session: AsyncSession, courier_id: UUID, since: datetime) -> Sequence[Delivery]:
    """Deliveries the courier completed since `since`."""
    query = select(Delivery).where(
        Delivery.courier_id == courier_id,
        Delivery.status == DeliveryStatus.DELIVERED,
        Delivery.delivered_at >= since,
    )
    return (await session.execute(query)).scalars().all()


async def insert_delivery(session: AsyncSession, values: dict[str, Any]) -> Delivery | None:
    """Inserts a delivery unless the order already has one; returns it only when inserted."""
    result = await session.execute(
        insert(Delivery)
        .values(**values)
        .on_conflict_do_nothing(index_elements=[Delivery.order_id])
        .returning(Delivery)
    )
    return result.scalar_one_or_none()


# --- Signals that arrived before their delivery ---------------------------------


async def take_signal(session: AsyncSession, order_id: UUID) -> PendingOrderSignal | None:
    """Removes and returns early news about an order, if any arrived."""
    signal = await session.get(PendingOrderSignal, order_id, with_for_update=True)
    if signal is not None:
        await session.delete(signal)
    return signal


async def record_signal(
    session: AsyncSession, order_id: UUID, *, food_ready: bool = False, cancelled: bool = False
) -> None:
    """Remembers that the order is ready or cancelled, for a delivery that does not exist yet."""
    stmt = insert(PendingOrderSignal).values(order_id=order_id, food_ready=food_ready, cancelled=cancelled)
    await session.execute(
        stmt.on_conflict_do_update(
            index_elements=[PendingOrderSignal.order_id],
            set_={
                "food_ready": PendingOrderSignal.food_ready | stmt.excluded.food_ready,
                "cancelled": PendingOrderSignal.cancelled | stmt.excluded.cancelled,
                "updated_at": func.now(),
            },
        )
    )
