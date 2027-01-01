"""Structured JSON logs with the service name, request id and trace ids on every line."""

import logging
import sys
from typing import Any

import structlog
from opentelemetry import trace
from structlog.typing import EventDict, FilteringBoundLogger, WrappedLogger


def _add_trace_ids(_logger: WrappedLogger, _method: str, event: EventDict) -> EventDict:
    """Adds the current trace and span ids so a log line can be found from Jaeger."""
    ctx = trace.get_current_span().get_span_context()
    if ctx.is_valid:
        event["trace_id"] = format(ctx.trace_id, "032x")
        event["span_id"] = format(ctx.span_id, "016x")
    return event


def configure_logging(service: str, level: str = "info") -> None:
    """Sends structlog and standard-library logs to stdout as one JSON object per line."""
    log_level = logging.getLevelNamesMapping().get(level.upper(), logging.INFO)

    def add_service(_logger: WrappedLogger, _method: str, event: EventDict) -> EventDict:
        event.setdefault("service", service)
        return event

    shared: list[Any] = [
        # request_id and other per-request fields are bound with structlog.contextvars.
        structlog.contextvars.merge_contextvars,
        structlog.processors.add_log_level,
        structlog.processors.TimeStamper(fmt="iso", utc=True),
        add_service,
        _add_trace_ids,
    ]
    structlog.configure(
        processors=[
            *shared,
            structlog.processors.dict_tracebacks,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(log_level),
        logger_factory=structlog.PrintLoggerFactory(sys.stdout),
        cache_logger_on_first_use=True,
    )

    # Libraries (uvicorn, aio-pika, alembic) log through the standard library; render
    # them as the same JSON so every line in the container looks alike.
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(
        structlog.stdlib.ProcessorFormatter(
            foreign_pre_chain=shared,
            processors=[
                structlog.stdlib.ProcessorFormatter.remove_processors_meta,
                structlog.processors.dict_tracebacks,
                structlog.processors.JSONRenderer(),
            ],
        )
    )
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(log_level)
    # uvicorn's access log duplicates the request line the service writes itself.
    logging.getLogger("uvicorn.access").disabled = True
    # httpx logs every request at info, which floods the simulator's output.
    for noisy in ("aiormq", "aio_pika", "httpx", "httpcore"):
        logging.getLogger(noisy).setLevel(max(log_level, logging.WARNING))


def get_logger(name: str) -> FilteringBoundLogger:
    """Returns a logger whose lines carry `logger_name=<name>`."""
    # A lazy proxy: module-level loggers pick up the configuration made later at startup.
    logger: FilteringBoundLogger = structlog.get_logger(logger_name=name)
    return logger
