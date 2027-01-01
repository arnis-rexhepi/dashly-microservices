"""Database tables of the delivery service."""

from datetime import datetime
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    PrimaryKeyConstraint,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from delivery.eta import Vehicle
from delivery.geo import GeoPoint


class CourierStatus(StrEnum):
    """Whether a courier can take work."""

    OFFLINE = "offline"
    AVAILABLE = "available"
    BUSY = "busy"


class DeliveryStatus(StrEnum):
    """Where a delivery is in its life."""

    SEARCHING = "searching"
    OFFERED = "offered"
    ASSIGNED = "assigned"
    PICKED_UP = "picked_up"
    DELIVERED = "delivered"
    FAILED = "failed"
    CANCELLED = "cancelled"


ACTIVE_STATUSES = (DeliveryStatus.ASSIGNED, DeliveryStatus.PICKED_UP)
FINAL_STATUSES = (DeliveryStatus.DELIVERED, DeliveryStatus.FAILED, DeliveryStatus.CANCELLED)


def _in(values: tuple[StrEnum, ...]) -> str:
    return ", ".join(f"'{v.value}'" for v in values)


class Base(DeclarativeBase):
    """Base class for every table."""

    metadata = MetaData(
        naming_convention={
            "ix": "%(table_name)s_%(column_0_name)s_idx",
            "uq": "%(table_name)s_%(column_0_name)s_key",
            "ck": "%(table_name)s_%(constraint_name)s_check",
            "fk": "%(table_name)s_%(column_0_name)s_fkey",
            "pk": "%(table_name)s_pkey",
        }
    )


class Courier(Base):
    """A courier profile, created the first time the courier opens the app."""

    __tablename__ = "couriers"
    __table_args__ = (
        CheckConstraint(f"vehicle IN ({_in(tuple(Vehicle))})", name="vehicle"),
        CheckConstraint(f"status IN ({_in(tuple(CourierStatus))})", name="status"),
    )

    user_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    vehicle: Mapped[str] = mapped_column(Text, default=Vehicle.BICYCLE.value)
    status: Mapped[str] = mapped_column(Text, default=CourierStatus.OFFLINE.value)
    last_lat: Mapped[float | None] = mapped_column(Float)
    last_lng: Mapped[float | None] = mapped_column(Float)
    last_heading: Mapped[float | None] = mapped_column(Float)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    @property
    def last_position(self) -> GeoPoint | None:
        """The last position saved in the database, if any."""
        if self.last_lat is None or self.last_lng is None:
            return None
        return GeoPoint(self.last_lat, self.last_lng)


class Delivery(Base):
    """One order's trip from the restaurant to the customer, and the search for its courier."""

    __tablename__ = "deliveries"
    __table_args__ = (
        CheckConstraint(f"status IN ({_in(tuple(DeliveryStatus))})", name="status"),
        # The database itself guarantees a courier never holds two active deliveries
        # or two open offers, even if two requests race.
        Index(
            "deliveries_one_active_per_courier_idx",
            "courier_id",
            unique=True,
            postgresql_where=text(f"status IN ({_in(ACTIVE_STATUSES)})"),
        ),
        Index(
            "deliveries_one_offer_per_courier_idx",
            "offered_courier_id",
            unique=True,
            postgresql_where=text(f"status = '{DeliveryStatus.OFFERED.value}'"),
        ),
        Index(
            "deliveries_searching_idx",
            "search_started_at",
            postgresql_where=text(
                f"status IN ('{DeliveryStatus.SEARCHING.value}', '{DeliveryStatus.OFFERED.value}')"
            ),
        ),
        Index("deliveries_courier_history_idx", "courier_id", "delivered_at"),
        Index("deliveries_customer_id_idx", "customer_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    order_id: Mapped[UUID] = mapped_column(Uuid, unique=True)
    customer_id: Mapped[UUID] = mapped_column(Uuid)
    restaurant_id: Mapped[UUID] = mapped_column(Uuid)
    restaurant_name: Mapped[str] = mapped_column(Text)

    pickup_line: Mapped[str] = mapped_column(Text)
    pickup_notes: Mapped[str | None] = mapped_column(Text)
    pickup_lat: Mapped[float] = mapped_column(Float)
    pickup_lng: Mapped[float] = mapped_column(Float)
    dropoff_line: Mapped[str] = mapped_column(Text)
    dropoff_notes: Mapped[str | None] = mapped_column(Text)
    dropoff_lat: Mapped[float] = mapped_column(Float)
    dropoff_lng: Mapped[float] = mapped_column(Float)

    ready_by: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    food_ready: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(Text, default=DeliveryStatus.SEARCHING.value)

    courier_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("couriers.user_id"))
    offered_courier_id: Mapped[UUID | None] = mapped_column(Uuid)
    offer_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    offer_distance_m: Mapped[int | None] = mapped_column(Integer)
    declined_courier_ids: Mapped[list[UUID]] = mapped_column(
        ARRAY(Uuid), default=list, server_default=text("'{}'")
    )
    expired_courier_ids: Mapped[list[UUID]] = mapped_column(
        ARRAY(Uuid), default=list, server_default=text("'{}'")
    )
    offers_made: Mapped[int] = mapped_column(Integer, default=0)

    search_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    assigned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    picked_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    estimated_delivery_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    @property
    def pickup(self) -> GeoPoint:
        """The restaurant's position."""
        return GeoPoint(self.pickup_lat, self.pickup_lng)

    @property
    def dropoff(self) -> GeoPoint:
        """The customer's position."""
        return GeoPoint(self.dropoff_lat, self.dropoff_lng)

    @property
    def skipped_courier_ids(self) -> set[UUID]:
        """Couriers who declined this delivery or let its offer expire; they are not asked again."""
        return {*self.declined_courier_ids, *self.expired_courier_ids}


class PendingOrderSignal(Base):
    """Order news that arrived before the delivery existed (messages can arrive out of order).

    When `delivery.assignment_requested` finally arrives, these flags are applied to the
    new delivery and the row is removed.
    """

    __tablename__ = "pending_order_signals"

    order_id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    food_ready: Mapped[bool] = mapped_column(Boolean, default=False)
    cancelled: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class OutboxRow(Base):
    """An event waiting to be published (transactional outbox)."""

    __tablename__ = "outbox"
    __table_args__ = (
        Index("outbox_unpublished_idx", "created_at", postgresql_where=text("published_at IS NULL")),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True)
    routing_key: Mapped[str] = mapped_column(Text)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    headers: Mapped[dict[str, str]] = mapped_column(JSONB, server_default=text("'{}'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(Integer, server_default=text("0"))
    last_error: Mapped[str | None] = mapped_column(Text)


class ProcessedMessage(Base):
    """A message this service already handled (idempotent consumer inbox)."""

    __tablename__ = "processed_messages"
    __table_args__ = (PrimaryKeyConstraint("consumer", "message_id", name="processed_messages_pkey"),)

    consumer: Mapped[str] = mapped_column(Text)
    message_id: Mapped[UUID] = mapped_column(Uuid)
    processed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
