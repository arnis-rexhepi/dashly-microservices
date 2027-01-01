"""OpenTelemetry tracing over OTLP/HTTP. Started before anything else so every client is instrumented."""

from fastapi import FastAPI
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.asyncpg import AsyncPGInstrumentor
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.redis import RedisInstrumentor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

# Probes and metrics scrapes would only add noise to Jaeger.
EXCLUDED_URLS = "health/live,health/ready,metrics"

_provider: TracerProvider | None = None


def start_telemetry(service: str, version: str, endpoint: str | None) -> None:
    """Sends traces to the collector. Without an endpoint tracing stays off.

    Trace context still flows through (W3C `traceparent`) either way, so other
    services' traces are not broken by this one.
    """
    global _provider  # noqa: PLW0603 - one tracer provider per process, set once at startup
    if not endpoint or _provider is not None:
        return
    provider = TracerProvider(resource=Resource.create({"service.name": service, "service.version": version}))
    provider.add_span_processor(
        BatchSpanProcessor(OTLPSpanExporter(endpoint=f"{endpoint.rstrip('/')}/v1/traces"))
    )
    trace.set_tracer_provider(provider)
    _provider = provider
    AsyncPGInstrumentor().instrument()  # type: ignore[no-untyped-call]
    RedisInstrumentor().instrument()
    HTTPXClientInstrumentor().instrument()


def instrument_app(app: FastAPI) -> None:
    """Creates a server span for every HTTP request (when tracing is on)."""
    if _provider is not None:
        FastAPIInstrumentor.instrument_app(app, excluded_urls=EXCLUDED_URLS)


def shutdown_telemetry() -> None:
    """Flushes spans that are still buffered."""
    if _provider is not None:
        _provider.shutdown()
