"""Routes for customers tracking their order, and for admins."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query

from delivery.api.deps import ERRORS, AdminUser, CustomerOrAdmin, Tracking
from delivery.api.schemas import AdminCourierOut, OrderDeliveryOut, Page

router = APIRouter(responses=ERRORS)


@router.get(
    "/deliveries/orders/{order_id}",
    tags=["deliveries"],
    summary="The delivery of an order, with the courier's live position and ETA",
    responses={404: {"description": "No delivery for this order (yet), or not the caller's order"}},
)
async def order_delivery(order_id: UUID, user: CustomerOrAdmin, tracking: Tracking) -> OrderDeliveryOut:
    """Visible to the order's customer and to admins."""
    return OrderDeliveryOut.of(await tracking.for_order(user, order_id))


@router.get("/admin/couriers", tags=["admin"], summary="Every courier with status and last position")
async def admin_couriers(
    _admin: AdminUser,
    tracking: Tracking,
    status: Annotated[Literal["offline", "available", "busy"] | None, Query()] = None,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(alias="pageSize", ge=1, le=200)] = 50,
) -> Page[AdminCourierOut]:
    """Paginated, ordered by name."""
    entries, total = await tracking.fleet(status, page, page_size)
    return Page[AdminCourierOut](
        items=[AdminCourierOut.of(e) for e in entries], page=page, page_size=page_size, total=total
    )
