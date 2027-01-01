"""Rules for who may move a delivery to its next status, and when.

Each guard raises an AppError with the right status code and a stable error code, so
the courier app can show a clear message. They read only the delivery row, which makes
them easy to test without a database.
"""

from datetime import datetime
from uuid import UUID

from delivery.errors import AppError
from delivery.models import Delivery, DeliveryStatus


def _involved(delivery: Delivery, courier_id: UUID) -> bool:
    return courier_id in {delivery.offered_courier_id, delivery.courier_id} or courier_id in (
        delivery.skipped_courier_ids
    )


def check_offer_answer(delivery: Delivery, courier_id: UUID, now: datetime) -> None:
    """A courier may accept or decline only an offer made to them that has not expired."""
    if not _involved(delivery, courier_id):
        raise AppError.forbidden("This delivery was not offered to you.")
    is_open = (
        delivery.status == DeliveryStatus.OFFERED
        and delivery.offered_courier_id == courier_id
        and delivery.offer_expires_at is not None
        and now < delivery.offer_expires_at
    )
    if not is_open:
        raise AppError.conflict("offer_expired", "This offer is no longer available.")


def check_pickup(delivery: Delivery, courier_id: UUID) -> None:
    """Only the assigned courier picks up, once, and only when the restaurant has the food ready."""
    if delivery.courier_id != courier_id:
        raise AppError.forbidden("This delivery is not assigned to you.")
    if delivery.status != DeliveryStatus.ASSIGNED:
        raise AppError.conflict("invalid_status", f"The delivery is {delivery.status.replace('_', ' ')}.")
    if not delivery.food_ready:
        raise AppError.conflict("food_not_ready", "The restaurant has not marked the order as ready yet.")


def check_deliver(delivery: Delivery, courier_id: UUID) -> None:
    """Only the assigned courier delivers, and only after picking the food up."""
    if delivery.courier_id != courier_id:
        raise AppError.forbidden("This delivery is not assigned to you.")
    if delivery.status != DeliveryStatus.PICKED_UP:
        raise AppError.conflict("invalid_status", "Pick the order up before marking it delivered.")


def release_offer(delivery: Delivery, courier_id: UUID, *, declined: bool) -> None:
    """Takes the open offer back from a courier so the dispatcher asks the next one.

    The courier is remembered so this delivery is never offered to them again.
    """
    if declined:
        delivery.declined_courier_ids = [*delivery.declined_courier_ids, courier_id]
    else:
        delivery.expired_courier_ids = [*delivery.expired_courier_ids, courier_id]
    delivery.status = DeliveryStatus.SEARCHING
    delivery.offered_courier_id = None
    delivery.offer_expires_at = None
    delivery.offer_distance_m = None
