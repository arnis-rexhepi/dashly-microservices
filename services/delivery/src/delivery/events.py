"""Builds the data of every event this service publishes, exactly as the contracts describe it."""

from datetime import datetime
from typing import Any
from uuid import UUID

from delivery.clock import iso
from delivery.geo import GeoPoint
from delivery.models import Courier, Delivery

# Message names.
ASSIGNMENT_REQUESTED = "delivery.assignment_requested"
ORDER_READY = "restaurant.order_ready"
ORDER_CANCELLED = "order.cancelled"
COURIER_OFFERED = "delivery.courier_offered"
COURIER_ASSIGNED = "delivery.courier_assigned"
NO_COURIER_FOUND = "delivery.no_courier_found"
PICKED_UP = "delivery.picked_up"
DELIVERED = "delivery.delivered"
LOCATION_UPDATED = "delivery.location_updated"


def address(line: str, lat: float, lng: float, notes: str | None) -> dict[str, Any]:
    """An address in the shared `Address` shape."""
    out: dict[str, Any] = {"line": line, "location": {"lat": lat, "lng": lng}}
    if notes:
        out["notes"] = notes
    return out


def pickup_address(delivery: Delivery) -> dict[str, Any]:
    """The restaurant's address."""
    return address(delivery.pickup_line, delivery.pickup_lat, delivery.pickup_lng, delivery.pickup_notes)


def dropoff_address(delivery: Delivery) -> dict[str, Any]:
    """The customer's address."""
    return address(delivery.dropoff_line, delivery.dropoff_lat, delivery.dropoff_lng, delivery.dropoff_notes)


def courier_offered(
    delivery: Delivery, courier_id: UUID, distance_m: float, expires_at: datetime
) -> dict[str, Any]:
    """`delivery.courier_offered`: one courier was asked to take the delivery."""
    return {
        "deliveryId": str(delivery.id),
        "orderId": str(delivery.order_id),
        "courierId": str(courier_id),
        "restaurantName": delivery.restaurant_name,
        "pickup": pickup_address(delivery),
        "dropoff": dropoff_address(delivery),
        "distanceMeters": max(0, round(distance_m)),
        "expiresAt": iso(expires_at),
    }


def courier_assigned(delivery: Delivery, courier: Courier, estimated_delivery_at: datetime) -> dict[str, Any]:
    """`delivery.courier_assigned`: a courier accepted."""
    return {
        "deliveryId": str(delivery.id),
        "orderId": str(delivery.order_id),
        "courierId": str(courier.user_id),
        "courierName": courier.name,
        "vehicle": courier.vehicle,
        "estimatedDeliveryAt": iso(estimated_delivery_at),
    }


def no_courier_found(delivery: Delivery) -> dict[str, Any]:
    """`delivery.no_courier_found`: the search gave up; the order service refunds the customer."""
    return {
        "deliveryId": str(delivery.id),
        "orderId": str(delivery.order_id),
        "attempts": delivery.offers_made,
    }


def picked_up(delivery: Delivery, courier_id: UUID, estimated_delivery_at: datetime) -> dict[str, Any]:
    """`delivery.picked_up`: the courier has the food."""
    return {
        "deliveryId": str(delivery.id),
        "orderId": str(delivery.order_id),
        "courierId": str(courier_id),
        "estimatedDeliveryAt": iso(estimated_delivery_at),
    }


def delivered(delivery: Delivery, courier_id: UUID, delivered_at: datetime) -> dict[str, Any]:
    """`delivery.delivered`: the customer has the food."""
    return {
        "deliveryId": str(delivery.id),
        "orderId": str(delivery.order_id),
        "courierId": str(courier_id),
        "deliveredAt": iso(delivered_at),
    }


def location_updated(
    courier_id: UUID,
    point: GeoPoint,
    heading: float | None,
    recorded_at: datetime,
    delivery: Delivery | None = None,
    eta_seconds: int | None = None,
) -> dict[str, Any]:
    """`delivery.location_updated`: a live courier position, with the order when on a delivery."""
    data: dict[str, Any] = {
        "courierId": str(courier_id),
        "location": {"lat": point.lat, "lng": point.lng},
        "recordedAt": iso(recorded_at),
    }
    if heading is not None:
        data["heading"] = heading
    if delivery is not None:
        data["orderId"] = str(delivery.order_id)
        data["deliveryId"] = str(delivery.id)
    if eta_seconds is not None:
        data["etaSeconds"] = max(0, eta_seconds)
    return data
