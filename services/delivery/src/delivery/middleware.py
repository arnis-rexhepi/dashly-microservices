"""Request ids, request metrics and one log line per request."""

import re
import time
import uuid

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from delivery.logging import get_logger
from delivery.metrics import HTTP_DURATION
from delivery.request_context import bind_request_id

log = get_logger("http")

_REQUEST_ID = re.compile(r"^[A-Za-z0-9._-]{8,128}$")
# Probes and scrapes are frequent and boring; they are not logged.
_QUIET_PATHS = frozenset({"/health/live", "/health/ready", "/metrics"})


class RequestContextMiddleware:
    """Gives every request an id, returns it in `X-Request-ID`, and records metrics and a log line.

    The gateway sets `X-Request-ID`; keeping it means one id follows the request through
    every service. Without a valid one a new id is created.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming = Headers(scope=scope).get("x-request-id", "")
        request_id = incoming if _REQUEST_ID.match(incoming) else str(uuid.uuid4())
        scope.setdefault("state", {})["request_id"] = request_id
        status = 500
        started = time.perf_counter()

        async def send_with_id(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                MutableHeaders(scope=message)["x-request-id"] = request_id
            await send(message)

        with bind_request_id(request_id):
            try:
                await self.app(scope, receive, send_with_id)
            finally:
                elapsed = time.perf_counter() - started
                # The route template (e.g. /courier/offers/{delivery_id}/accept) keeps metric
                # labels few; built-in pages such as /openapi.json have no template, so use the path.
                route = getattr(scope.get("route"), "path", None) or (
                    scope["path"] if status != 404 else "unmatched"
                )
                HTTP_DURATION.labels(scope["method"], route, str(status)).observe(elapsed)
                if scope["path"] not in _QUIET_PATHS:
                    log.info(
                        "request",
                        method=scope["method"],
                        route=route,
                        status=status,
                        duration_ms=round(elapsed * 1000),
                    )
