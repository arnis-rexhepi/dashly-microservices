"""The FastAPI application."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from delivery.api import courier, deliveries, health
from delivery.config import Settings, get_settings
from delivery.container import Container
from delivery.errors import register_error_handlers
from delivery.middleware import RequestContextMiddleware
from delivery.telemetry import instrument_app

DESCRIPTION = """
Couriers, delivery offers and assignment, live courier location and estimated delivery times.

Every route except the probes needs `Authorization: Bearer <access token>` from the auth service.
Errors look like `{"error": {"code", "message", "fields?", "requestId"}}`.
"""


def create_app(settings: Settings | None = None, container: Container | None = None) -> FastAPI:
    """Builds the app. Pass a ready `container` (tests) to skip connecting to real infrastructure."""
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if container is not None:
            yield
            return
        built = Container.build(settings)
        app.state.container = built
        await built.start()
        try:
            yield
        finally:
            await built.stop()

    app = FastAPI(
        title="Dashly delivery service",
        version=settings.service_version,
        description=DESCRIPTION,
        lifespan=lifespan,
        openapi_url="/openapi.json",
        docs_url="/docs",
        redoc_url=None,
    )
    if container is not None:
        app.state.container = container
    register_error_handlers(app)
    app.add_middleware(RequestContextMiddleware)
    app.include_router(health.router)
    app.include_router(courier.router)
    app.include_router(deliveries.router)
    instrument_app(app)
    return app
