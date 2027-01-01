"""Errors that are safe to show to callers, and the handlers that turn every error into one JSON shape.

Every error response looks like
`{"error": {"code": "...", "message": "...", "fields": {...}, "requestId": "..."}}`,
with a stable `code` the frontend can switch on.
"""

from collections.abc import Sequence
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from delivery.logging import get_logger

log = get_logger(__name__)


class AppError(Exception):
    """An error with an HTTP status and a stable code, shown to the caller as is."""

    def __init__(self, status: int, code: str, message: str, fields: dict[str, str] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.fields = fields

    @classmethod
    def unauthorized(cls, message: str = "Sign in to continue.") -> AppError:
        """401: no valid access token."""
        return cls(401, "unauthorized", message)

    @classmethod
    def forbidden(cls, message: str = "You do not have access to this.") -> AppError:
        """403: wrong role, or not the caller's resource."""
        return cls(403, "forbidden", message)

    @classmethod
    def not_found(cls, what: str = "Resource") -> AppError:
        """404: the resource does not exist."""
        return cls(404, "not_found", f"{what} was not found.")

    @classmethod
    def conflict(cls, code: str, message: str) -> AppError:
        """409: the request does not fit the current state."""
        return cls(409, code, message)

    @classmethod
    def unavailable(
        cls, message: str = "A service we depend on is unavailable. Try again shortly."
    ) -> AppError:
        """503: a dependency is down."""
        return cls(503, "service_unavailable", message)


def request_id_of(request: Request) -> str | None:
    """The request id set by the request-id middleware."""
    value = request.scope.get("state", {}).get("request_id")
    return value if isinstance(value, str) else None


def error_body(
    code: str, message: str, request_id: str | None, fields: dict[str, str] | None = None
) -> dict[str, Any]:
    """Builds the shared error shape."""
    error: dict[str, Any] = {"code": code, "message": message}
    if fields:
        error["fields"] = fields
    if request_id:
        error["requestId"] = request_id
    return {"error": error}


def validation_fields(errors: Sequence[Any]) -> dict[str, str]:
    """Turns pydantic errors into `{"field.path": "message"}`, dropping the body/query prefix."""
    fields: dict[str, str] = {}
    for err in errors:
        loc = [str(part) for part in err.get("loc", ())]
        scope = loc[0] if loc else "body"
        path = ".".join(loc[1:]) if loc and loc[0] in {"body", "query", "path", "header"} else ".".join(loc)
        fields.setdefault(path or scope, str(err.get("msg", "is invalid")))
    return fields


async def _app_error(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, AppError)  # noqa: S101 - registered only for AppError
    return JSONResponse(
        error_body(exc.code, exc.message, request_id_of(request), exc.fields), status_code=exc.status
    )


async def _validation_error(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, RequestValidationError)  # noqa: S101 - registered only for this type
    errors = exc.errors()
    # A body that is not even JSON is malformed input (400), not a field problem (422).
    if any(err.get("type") == "json_invalid" for err in errors):
        return JSONResponse(
            error_body("bad_request", "The request body is not valid JSON.", request_id_of(request)),
            status_code=400,
        )
    return JSONResponse(
        error_body(
            "validation_failed", "Some fields are invalid.", request_id_of(request), validation_fields(errors)
        ),
        status_code=422,
    )


async def _http_error(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, StarletteHTTPException)  # noqa: S101 - registered only for this type
    if exc.status_code == 404:
        code, message = "not_found", "This endpoint does not exist."
    elif exc.status_code == 405:
        code, message = "method_not_allowed", "This method is not allowed here."
    else:
        code, message = "bad_request", str(exc.detail)
    return JSONResponse(
        error_body(code, message, request_id_of(request)), status_code=exc.status_code, headers=exc.headers
    )


async def _unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    log.error("request failed", exc_info=exc)
    return JSONResponse(
        error_body("internal_error", "Something went wrong on our side.", request_id_of(request)),
        status_code=500,
    )


def register_error_handlers(app: FastAPI) -> None:
    """Makes every error leave the service in the shared shape."""
    app.add_exception_handler(AppError, _app_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(StarletteHTTPException, _http_error)
    app.add_exception_handler(Exception, _unexpected_error)
