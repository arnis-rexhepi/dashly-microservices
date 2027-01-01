"""FastAPI dependencies that hand routes the services built at startup."""

from typing import Annotated, Any

from fastapi import Depends, Request

from delivery.auth import AuthUser, require_role
from delivery.services.couriers import CourierService
from delivery.services.tracking import TrackingService


def get_courier_service(request: Request) -> CourierService:
    """The courier service of this app."""
    service: CourierService = request.app.state.container.couriers
    return service


def get_tracking_service(request: Request) -> TrackingService:
    """The tracking service of this app."""
    service: TrackingService = request.app.state.container.tracking
    return service


Couriers = Annotated[CourierService, Depends(get_courier_service)]
Tracking = Annotated[TrackingService, Depends(get_tracking_service)]
CourierUser = Annotated[AuthUser, Depends(require_role("courier"))]
AdminUser = Annotated[AuthUser, Depends(require_role("admin"))]
CustomerOrAdmin = Annotated[AuthUser, Depends(require_role("customer", "admin"))]

# Shared error responses for the OpenAPI document. The type matches what
# FastAPI's `responses` parameter expects.
ERRORS: dict[int | str, dict[str, Any]] = {
    401: {"description": "Not signed in"},
    403: {"description": "Wrong role, or not your resource"},
    422: {"description": "Validation failed"},
}
