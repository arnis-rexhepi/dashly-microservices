"""Test data builders shared by unit and integration tests."""

import json
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from delivery.config import Settings
from delivery.models import Delivery, DeliveryStatus

CONTRACTS = Settings().contracts_dir
EXAMPLES = CONTRACTS.parent / "examples"


def example(name: str) -> dict[str, Any]:
    """The example message for `<type>.v1` from packages/contracts/examples."""
    data: dict[str, Any] = json.loads(Path(EXAMPLES / f"{name}.v1.json").read_text(encoding="utf-8"))
    return data


NOW = datetime(2026, 12, 21, 12, 0, tzinfo=UTC)


def make_delivery(**overrides: Any) -> Delivery:
    """An in-memory delivery near central Prishtina (no database needed)."""
    values: dict[str, Any] = {
        "id": uuid.uuid7(),
        "order_id": uuid.uuid4(),
        "customer_id": uuid.uuid4(),
        "restaurant_id": uuid.uuid4(),
        "restaurant_name": "Qebaptore te Sheshi",
        "pickup_line": "Rr. Garibaldi 8, Prishtinë",
        "pickup_notes": None,
        "pickup_lat": 42.6608,
        "pickup_lng": 21.1641,
        "dropoff_line": "Rr. Fehmi Agani 20, Prishtinë",
        "dropoff_notes": "Second floor",
        "dropoff_lat": 42.6571,
        "dropoff_lng": 21.1607,
        "ready_by": NOW + timedelta(minutes=15),
        "food_ready": False,
        "status": DeliveryStatus.SEARCHING.value,
        "courier_id": None,
        "offered_courier_id": None,
        "offer_expires_at": None,
        "offer_distance_m": None,
        "declined_courier_ids": [],
        "expired_courier_ids": [],
        "offers_made": 0,
        "search_started_at": NOW,
        "estimated_delivery_at": None,
        "updated_at": NOW,
    }
    values.update(overrides)
    return Delivery(**values)
