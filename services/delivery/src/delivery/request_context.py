"""The request id of the work in progress, so logs and outgoing messages can carry it."""

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

import structlog

_request_id: ContextVar[str | None] = ContextVar("request_id", default=None)


def current_request_id() -> str | None:
    """The request id of the HTTP request or message being handled, if any."""
    return _request_id.get()


@contextmanager
def bind_request_id(request_id: str | None) -> Iterator[None]:
    """Makes `request_id` current (and adds it to every log line) inside the block."""
    token = _request_id.set(request_id)
    bound = structlog.contextvars.bind_contextvars(request_id=request_id) if request_id else None
    try:
        yield
    finally:
        if bound is not None:
            structlog.contextvars.reset_contextvars(**bound)
        _request_id.reset(token)
