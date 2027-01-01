"""Typed views of the messages this service consumes.

The consumer has already validated each message against its JSON Schema; these models
only turn the JSON into Python types (UUIDs, datetimes) for the handlers.
"""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class _Message(BaseModel):
    # Unknown fields are ignored so producers can add optional fields without breaking us.
    model_config = ConfigDict(alias_generator=to_camel, validate_by_name=True, extra="ignore", frozen=True)


class GeoPointData(_Message):
    """A position."""

    lat: float
    lng: float


class AddressData(_Message):
    """An address with its position."""

    line: str
    location: GeoPointData
    notes: str | None = None


class AssignmentRequested(_Message):
    """`delivery.assignment_requested`: the restaurant accepted, find a courier."""

    order_id: UUID
    customer_id: UUID
    restaurant_id: UUID
    restaurant_name: str
    pickup: AddressData
    dropoff: AddressData
    ready_by: datetime


class OrderReady(_Message):
    """`restaurant.order_ready`: the food is packed and waiting."""

    order_id: UUID
    restaurant_id: UUID


class OrderCancelled(_Message):
    """`order.cancelled`: drop any work for this order."""

    order_id: UUID
    customer_id: UUID
    restaurant_id: UUID
    reason: str
    refund_required: bool
