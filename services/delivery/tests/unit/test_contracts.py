"""Contract tests: what we publish matches the shared schemas, and what we consume can be read."""

import json
import uuid
from datetime import timedelta
from typing import Any

import pytest

from delivery import events
from delivery.contracts import ContractError, ContractValidator
from delivery.geo import GeoPoint
from delivery.messages import AssignmentRequested, OrderCancelled, OrderReady
from delivery.messaging.outbox import OutboxWriter, build_envelope
from delivery.models import Courier, DeliveryStatus
from tests.factories import NOW, example, make_delivery

COURIER = Courier(user_id=uuid.uuid4(), name="Arben Berisha", vehicle="scooter", status="busy")


def published_events() -> list[tuple[str, dict[str, Any]]]:
    delivery = make_delivery(
        status=DeliveryStatus.ASSIGNED.value,
        courier_id=COURIER.user_id,
        offers_made=2,
        pickup_notes="Back door",
    )
    later = NOW + timedelta(minutes=25)
    return [
        (events.COURIER_OFFERED, events.courier_offered(delivery, COURIER.user_id, 812.4, NOW)),
        (events.COURIER_ASSIGNED, events.courier_assigned(delivery, COURIER, later)),
        (events.NO_COURIER_FOUND, events.no_courier_found(delivery)),
        (events.PICKED_UP, events.picked_up(delivery, COURIER.user_id, later)),
        (events.DELIVERED, events.delivered(delivery, COURIER.user_id, later)),
        (
            events.LOCATION_UPDATED,
            events.location_updated(COURIER.user_id, GeoPoint(42.66, 21.16), 271.5, NOW, delivery, 420),
        ),
        (
            events.LOCATION_UPDATED,
            events.location_updated(COURIER.user_id, GeoPoint(42.66, 21.16), None, NOW),
        ),
    ]


@pytest.mark.parametrize(
    ("event_type", "data"), published_events(), ids=lambda v: v if isinstance(v, str) else ""
)
def test_every_published_event_matches_its_schema(
    validator: ContractValidator, event_type: str, data: dict[str, Any]
) -> None:
    validator.validate_data(event_type, 1, data)
    # And the whole message, as it goes on the wire.
    envelope = build_envelope("delivery", event_type, data, correlation_id=str(uuid.uuid4()))
    parsed = validator.validate(json.dumps(envelope).encode())
    assert parsed.routing_key == f"{event_type}.v1"
    assert parsed.source == "delivery"


def test_negative_eta_is_clamped_to_zero(validator: ContractValidator) -> None:
    data = events.location_updated(COURIER.user_id, GeoPoint(42.66, 21.16), None, NOW, make_delivery(), -30)
    assert data["etaSeconds"] == 0
    validator.validate_data(events.LOCATION_UPDATED, 1, data)


def test_timestamps_use_the_shared_format() -> None:
    data = events.delivered(make_delivery(), COURIER.user_id, NOW)
    assert data["deliveredAt"] == "2026-12-21T12:00:00.000Z"


@pytest.mark.parametrize(
    ("name", "model"),
    [
        ("delivery.assignment_requested", AssignmentRequested),
        ("restaurant.order_ready", OrderReady),
        ("order.cancelled", OrderCancelled),
    ],
)
def test_every_consumed_example_validates_and_parses(
    validator: ContractValidator, name: str, model: type[AssignmentRequested | OrderReady | OrderCancelled]
) -> None:
    raw = json.dumps(example(name)).encode()
    envelope = validator.validate(raw)
    parsed = model.model_validate(envelope.data)
    assert str(parsed.order_id) == example(name)["data"]["orderId"]


def test_assignment_request_parses_addresses_and_time(validator: ContractValidator) -> None:
    envelope = validator.validate(json.dumps(example("delivery.assignment_requested")).encode())
    data = AssignmentRequested.model_validate(envelope.data)
    assert data.pickup.location.lat == pytest.approx(42.6608)
    assert data.dropoff.notes == "Second floor, ring twice"
    assert data.ready_by.tzinfo is not None


def test_broken_messages_are_rejected(validator: ContractValidator) -> None:
    good = example("restaurant.order_ready")
    with pytest.raises(ContractError, match="not valid JSON"):
        validator.validate(b"{nope")
    with pytest.raises(ContractError, match="envelope"):
        validator.validate(json.dumps({**good, "id": "not-a-uuid"}).encode())
    with pytest.raises(ContractError, match="occurredAt"):
        validator.validate(json.dumps({**good, "occurredAt": "yesterday"}).encode())
    with pytest.raises(ContractError, match="data"):
        validator.validate(json.dumps({**good, "data": {"orderId": good["data"]["orderId"]}}).encode())
    with pytest.raises(ContractError, match="no schema"):
        validator.validate(json.dumps({**good, "type": "restaurant.unknown_thing"}).encode())


async def test_outbox_refuses_an_event_that_breaks_its_contract(validator: ContractValidator) -> None:
    writer = OutboxWriter("delivery", validator)
    # The check happens before the database is touched, so no session is needed.
    with pytest.raises(ContractError, match="breaks its contract"):
        await writer.enqueue(None, events.DELIVERED, {"deliveryId": "x"})  # type: ignore[arg-type]
