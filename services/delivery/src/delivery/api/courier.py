"""Routes for the courier app."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query, Response, status

from delivery.api.deps import ERRORS, Couriers, CourierUser
from delivery.api.schemas import CourierDeliveryOut, CourierMeOut, LocationIn, Page, StatusIn
from delivery.eta import Vehicle
from delivery.geo import GeoPoint

router = APIRouter(prefix="/courier", tags=["courier"], responses=ERRORS)


@router.get("/me", summary="The courier's profile, status, open offer, active delivery and today's numbers")
async def me(user: CourierUser, couriers: Couriers) -> CourierMeOut:
    """Creates the courier profile on the first call."""
    return CourierMeOut.of(await couriers.overview(user))


@router.post(
    "/status",
    summary="Go online or offline",
    responses={409: {"description": "Cannot go offline or change vehicle during a delivery"}},
)
async def set_status(body: StatusIn, user: CourierUser, couriers: Couriers) -> CourierMeOut:
    """Going offline also declines an open offer."""
    location = GeoPoint(body.location.lat, body.location.lng) if body.location else None
    vehicle = Vehicle(body.vehicle) if body.vehicle else None
    return CourierMeOut.of(await couriers.set_status(user, body.online, location, vehicle))


@router.post(
    "/location",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Report the courier's live position",
    responses={503: {"description": "Live location storage is unavailable"}},
)
async def update_location(body: LocationIn, user: CourierUser, couriers: Couriers) -> Response:
    """Stored in Redis and shared live with the customer while on a delivery."""
    await couriers.update_location(user, GeoPoint(body.lat, body.lng), body.heading)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/offers/{delivery_id}/accept",
    summary="Accept an offered delivery",
    responses={
        404: {"description": "No such delivery"},
        409: {"description": "Offer expired or already busy"},
    },
)
async def accept_offer(delivery_id: UUID, user: CourierUser, couriers: Couriers) -> CourierDeliveryOut:
    """Only the courier the delivery was offered to, before the offer expires."""
    return CourierDeliveryOut.of(await couriers.accept(user, delivery_id))


@router.post(
    "/offers/{delivery_id}/decline",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Decline an offered delivery",
    responses={404: {"description": "No such delivery"}, 409: {"description": "Offer expired"}},
)
async def decline_offer(delivery_id: UUID, user: CourierUser, couriers: Couriers) -> Response:
    """The delivery is then offered to the next nearest courier."""
    await couriers.decline(user, delivery_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/deliveries/{delivery_id}/pickup",
    summary="Mark the food as picked up",
    responses={
        404: {"description": "No such delivery"},
        409: {"description": "Food not ready or wrong status"},
    },
)
async def pickup(delivery_id: UUID, user: CourierUser, couriers: Couriers) -> CourierDeliveryOut:
    """Only the assigned courier, once the restaurant marked the order ready (else `409 food_not_ready`)."""
    return CourierDeliveryOut.of(await couriers.pickup(user, delivery_id))


@router.post(
    "/deliveries/{delivery_id}/deliver",
    summary="Mark the food as delivered",
    responses={404: {"description": "No such delivery"}, 409: {"description": "Not picked up yet"}},
)
async def deliver(delivery_id: UUID, user: CourierUser, couriers: Couriers) -> CourierDeliveryOut:
    """Only the assigned courier, after pickup. The courier becomes available again."""
    return CourierDeliveryOut.of(await couriers.deliver(user, delivery_id))


@router.get("/deliveries", summary="The courier's active delivery or past deliveries")
async def list_deliveries(
    user: CourierUser,
    couriers: Couriers,
    scope: Annotated[Literal["active", "history"], Query()] = "active",
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(alias="pageSize", ge=1, le=100)] = 20,
) -> Page[CourierDeliveryOut]:
    """`active` returns at most one delivery; `history` is paginated, newest first."""
    views, total = await couriers.deliveries(user, scope, page, page_size)
    return Page[CourierDeliveryOut](
        items=[CourierDeliveryOut.of(v) for v in views], page=page, page_size=page_size, total=total
    )
