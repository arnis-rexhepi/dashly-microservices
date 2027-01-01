"""Health probes and Prometheus metrics."""

import asyncio
import time
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from prometheus_client import CONTENT_TYPE_LATEST

from delivery.metrics import render

type HealthCheck = Callable[[], Awaitable[None]]

router = APIRouter(include_in_schema=False)

CHECK_TIMEOUT_SECONDS = 2.0


@router.get("/health/live")
async def live() -> dict[str, str]:
    """The process is running."""
    return {"status": "up"}


async def _run_check(check: HealthCheck) -> dict[str, Any]:
    started = time.perf_counter()
    try:
        await asyncio.wait_for(check(), CHECK_TIMEOUT_SECONDS)
    except Exception as exc:  # noqa: BLE001 - any failure means the dependency is down
        message = str(exc) or type(exc).__name__
        return {
            "status": "down",
            "latencyMs": round((time.perf_counter() - started) * 1000),
            "error": message,
        }
    return {"status": "up", "latencyMs": round((time.perf_counter() - started) * 1000)}


@router.get("/health/ready")
async def ready(request: Request) -> JSONResponse:
    """Postgres, Redis and RabbitMQ answer; 503 when one of them does not."""
    container = request.app.state.container
    checks: dict[str, HealthCheck] = container.health_checks()
    results = await asyncio.gather(*(_run_check(check) for check in checks.values()))
    by_name = dict(zip(checks, results, strict=True))
    up = all(r["status"] == "up" for r in results)
    return JSONResponse(
        {
            "status": "up" if up else "down",
            "service": container.settings.service_name,
            "version": container.settings.service_version,
            "checks": by_name,
        },
        status_code=200 if up else 503,
    )


@router.get("/metrics")
async def metrics() -> Response:
    """Every metric in the Prometheus text format."""
    return Response(render(), media_type=CONTENT_TYPE_LATEST)
