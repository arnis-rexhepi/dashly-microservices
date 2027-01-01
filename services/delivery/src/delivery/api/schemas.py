"""Request and response bodies of the HTTP API (camelCase JSON, ISO 8601 UTC timestamps)."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer
from pydantic.alias_generators import to_camel

from delivery.clock import iso
from delivery.eta import Vehicle
from delivery.locations import Position
from delivery.models import Courier, Delivery
from delivery.services.couriers import CourierOverview, DeliveryView, TodayStats
from delivery.services.tracking import FleetEntry, OrderDelivery

# Timestamps leave the API in UTC with milliseconds and a trailing Z, like every other Dashly service.
type Timestamp = Annotated[datetime, PlainSerializer(iso, return_type=str, when_used="json")]


class Schema(BaseModel):
    """camelCase in JSON, snake_case in Python."""

    model_config = ConfigDict(alias_generator=to_camel, validate_by_name=True, validate_by_alias=True)


# --- Requests -----------------------------------------------------------------------


class GeoPointIn(Schema):
    """A position in degrees."""

    model_config = ConfigDict(extra="forbid")

    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lng: float = Field(ge=-180, le=180, allow_inf_nan=False)


class StatusIn(Schema):
    """Go online or offline."""

    model_config = ConfigDict(extra="forbid")

    online: bool
    location: GeoPointIn | None = None
    vehicle: Vehicle | None = None


class LocationIn(GeoPointIn):
    """A live position report from the courier app."""

    heading: float | None = Field(default=None, ge=0, le=360, allow_inf_nan=False)


# --- Responses ----------------------------------------------------------------------


class GeoPointOut(Schema):
    """A position in degrees."""

    lat: float
    lng: float


class AddressOut(Schema):
    """An address with its position."""

    line: str
    location: GeoPointOut
    notes: str | None = None


class PositionOut(Schema):
    """A courier's last reported position."""

    lat: float
    lng: float
    heading: float | None
    recorded_at: Timestamp

    @classmethod
    def of(cls, position: Position | None) -> PositionOut | None:
        """Builds the response, or None without a position."""
        if position is None:
            return None
        return cls(
            lat=position.point.lat,
            lng=position.point.lng,
            heading=position.heading,
            recorded_at=position.recorded_at,
        )


def _pickup(d: Delivery) -> AddressOut:
    return AddressOut(
        line=d.pickup_line, location=GeoPointOut(lat=d.pickup_lat, lng=d.pickup_lng), notes=d.pickup_notes
    )


def _dropoff(d: Delivery) -> AddressOut:
    return AddressOut(
        line=d.dropoff_line, location=GeoPointOut(lat=d.dropoff_lat, lng=d.dropoff_lng), notes=d.dropoff_notes
    )


class OfferOut(Schema):
    """A delivery offered to the courier, waiting for an answer."""

    delivery_id: UUID
    order_id: UUID
    restaurant_name: str
    pickup: AddressOut
    dropoff: AddressOut
    distance_meters: int = Field(description="From the courier to the restaurant when the offer was made.")
    ready_by: Timestamp
    expires_at: Timestamp

    @classmethod
    def of(cls, d: Delivery) -> OfferOut:
        """Builds the response from a delivery with an open offer."""
        return cls(
            delivery_id=d.id,
            order_id=d.order_id,
            restaurant_name=d.restaurant_name,
            pickup=_pickup(d),
            dropoff=_dropoff(d),
            distance_meters=d.offer_distance_m or 0,
            ready_by=d.ready_by,
            expires_at=d.offer_expires_at or d.updated_at,
        )


class CourierDeliveryOut(Schema):
    """A delivery as the courier sees it."""

    id: UUID
    order_id: UUID
    status: str
    restaurant_name: str
    pickup: AddressOut
    dropoff: AddressOut
    ready_by: Timestamp
    food_ready: bool
    assigned_at: Timestamp | None
    picked_up_at: Timestamp | None
    delivered_at: Timestamp | None
    estimated_delivery_at: Timestamp | None
    eta_seconds: int | None

    @classmethod
    def of(cls, view: DeliveryView) -> CourierDeliveryOut:
        """Builds the response from a delivery and its live ETA."""
        d = view.delivery
        return cls(
            id=d.id,
            order_id=d.order_id,
            status=d.status,
            restaurant_name=d.restaurant_name,
            pickup=_pickup(d),
            dropoff=_dropoff(d),
            ready_by=d.ready_by,
            food_ready=d.food_ready,
            assigned_at=d.assigned_at,
            picked_up_at=d.picked_up_at,
            delivered_at=d.delivered_at,
            estimated_delivery_at=d.estimated_delivery_at,
            eta_seconds=view.eta_seconds,
        )


class TodayOut(Schema):
    """The courier's numbers for today."""

    completed: int
    distance_meters: int

    @classmethod
    def of(cls, stats: TodayStats) -> TodayOut:
        """Builds the response."""
        return cls(completed=stats.completed, distance_meters=stats.distance_m)


class CourierMeOut(Schema):
    """The courier app's main screen."""

    id: UUID
    name: str
    vehicle: Vehicle
    status: str = Field(description="offline | available | busy")
    location: PositionOut | None
    last_seen_at: Timestamp | None
    offer: OfferOut | None
    active_delivery: CourierDeliveryOut | None
    today: TodayOut

    @classmethod
    def of(cls, o: CourierOverview) -> CourierMeOut:
        """Builds the response from the courier overview."""
        c = o.courier
        return cls(
            id=c.user_id,
            name=c.name,
            vehicle=Vehicle(c.vehicle),
            status=c.status,
            location=PositionOut.of(o.position),
            last_seen_at=c.last_seen_at,
            offer=OfferOut.of(o.offer) if o.offer else None,
            active_delivery=CourierDeliveryOut.of(DeliveryView(o.active, o.active_eta_seconds))
            if o.active
            else None,
            today=TodayOut.of(o.today),
        )


class CourierBriefOut(Schema):
    """The courier as the customer sees them."""

    id: UUID
    name: str
    vehicle: Vehicle

    @classmethod
    def of(cls, c: Courier) -> CourierBriefOut:
        """Builds the response."""
        return cls(id=c.user_id, name=c.name, vehicle=Vehicle(c.vehicle))


class OrderDeliveryOut(Schema):
    """The delivery of an order, for the customer's live tracking screen."""

    delivery_id: UUID
    order_id: UUID
    status: str
    food_ready: bool
    courier: CourierBriefOut | None
    courier_location: PositionOut | None
    pickup: AddressOut
    dropoff: AddressOut
    eta_seconds: int | None
    estimated_delivery_at: Timestamp | None

    @classmethod
    def of(cls, view: OrderDelivery) -> OrderDeliveryOut:
        """Builds the response."""
        d = view.delivery
        return cls(
            delivery_id=d.id,
            order_id=d.order_id,
            status=d.status,
            food_ready=d.food_ready,
            courier=CourierBriefOut.of(view.courier) if view.courier else None,
            courier_location=PositionOut.of(view.courier_position),
            pickup=_pickup(d),
            dropoff=_dropoff(d),
            eta_seconds=view.eta_seconds,
            estimated_delivery_at=d.estimated_delivery_at,
        )


class AdminCourierOut(Schema):
    """One courier on the admin screen."""

    id: UUID
    name: str
    vehicle: Vehicle
    status: str
    location: PositionOut | None
    last_seen_at: Timestamp | None
    active_delivery_id: UUID | None

    @classmethod
    def of(cls, entry: FleetEntry) -> AdminCourierOut:
        """Builds the response."""
        c = entry.courier
        return cls(
            id=c.user_id,
            name=c.name,
            vehicle=Vehicle(c.vehicle),
            status=c.status,
            location=PositionOut.of(entry.position),
            last_seen_at=c.last_seen_at,
            active_delivery_id=entry.active_delivery_id,
        )


class Page[T](Schema):
    """A page of a longer list."""

    items: list[T]
    page: int
    page_size: int
    total: int
