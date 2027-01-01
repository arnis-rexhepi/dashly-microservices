"""Prometheus metrics. The shared names match the Go and Node services so one dashboard covers all."""

from prometheus_client import (
    CollectorRegistry,
    Counter,
    Gauge,
    Histogram,
    generate_latest,
)
from prometheus_client.gc_collector import GCCollector
from prometheus_client.platform_collector import PlatformCollector
from prometheus_client.process_collector import ProcessCollector

REGISTRY = CollectorRegistry(auto_describe=True)
ProcessCollector(registry=REGISTRY)
PlatformCollector(registry=REGISTRY)
GCCollector(registry=REGISTRY)

HTTP_DURATION = Histogram(
    "http_server_request_duration_seconds",
    "Duration of HTTP requests handled by this service.",
    ["method", "route", "status"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5),
    registry=REGISTRY,
)

MESSAGES_CONSUMED = Counter(
    "dashly_messages_consumed_total",
    "Messages taken from RabbitMQ, by routing key and outcome.",
    ["routing_key", "outcome"],
    registry=REGISTRY,
)

MESSAGE_HANDLE_DURATION = Histogram(
    "dashly_message_handle_duration_seconds",
    "Time spent handling one message.",
    ["routing_key"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5),
    registry=REGISTRY,
)

MESSAGES_PUBLISHED = Counter(
    "dashly_messages_published_total",
    "Messages published to RabbitMQ, by routing key.",
    ["routing_key"],
    registry=REGISTRY,
)

OUTBOX_PENDING = Gauge(
    "dashly_outbox_pending",
    "Events written to the outbox but not yet published.",
    registry=REGISTRY,
)

# Business metrics.

OFFERS = Counter(
    "dashly_delivery_offers_total",
    "Delivery offers that were answered or ran out, by result (accepted, declined, expired).",
    ["result"],
    registry=REGISTRY,
)

ASSIGNMENT_SECONDS = Histogram(
    "dashly_delivery_assignment_seconds",
    "Time from the start of the courier search until a courier accepted.",
    buckets=(1, 2, 5, 10, 20, 30, 45, 60, 90, 120, 180),
    registry=REGISTRY,
)

COURIERS_ONLINE = Gauge(
    "dashly_couriers_online",
    "Couriers who are online right now (available or on a delivery).",
    registry=REGISTRY,
)

DELIVERIES_FAILED = Counter(
    "dashly_deliveries_failed_total",
    "Deliveries that found no courier in time.",
    registry=REGISTRY,
)


def render() -> bytes:
    """Returns every metric in the Prometheus text format."""
    return generate_latest(REGISTRY)
