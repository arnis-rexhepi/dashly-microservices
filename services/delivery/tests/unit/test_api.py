"""HTTP behaviour: auth, roles, validation and the shared error shape (services are faked)."""

import uuid
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from delivery.auth import AuthUser, TokenVerifier
from delivery.config import Settings
from delivery.errors import AppError
from delivery.geo import GeoPoint
from delivery.main import create_app
from delivery.models import Courier, DeliveryStatus
from delivery.services.couriers import CourierOverview, DeliveryView, TodayStats
from tests.auth_keys import TestKeys
from tests.factories import make_delivery

KEYS = TestKeys()


class FakeCouriers:
    def __init__(self) -> None:
        self.locations: list[tuple[GeoPoint, float | None]] = []

    async def overview(self, user: AuthUser) -> CourierOverview:
        courier = Courier(user_id=user.id, name=user.name, vehicle="scooter", status="available")
        offer = make_delivery(status=DeliveryStatus.OFFERED.value, offer_distance_m=640)
        offer.offer_expires_at = offer.search_started_at
        return CourierOverview(courier, None, offer, None, None, TodayStats(completed=3, distance_m=8100))

    async def update_location(self, user: AuthUser, point: GeoPoint, heading: float | None) -> None:
        self.locations.append((point, heading))

    async def pickup(self, user: AuthUser, delivery_id: uuid.UUID) -> DeliveryView:
        raise AppError.conflict("food_not_ready", "The restaurant has not marked the order as ready yet.")

    async def deliveries(
        self, user: AuthUser, scope: str, page: int, page_size: int
    ) -> tuple[list[Any], int]:
        return [], 0


async def _ok() -> None:
    return None


async def _down() -> None:
    raise ConnectionError("connection refused")


@pytest.fixture
def couriers() -> FakeCouriers:
    return FakeCouriers()


@pytest.fixture
def client(couriers: FakeCouriers) -> TestClient:
    container = SimpleNamespace(
        settings=Settings(),
        verifier=TokenVerifier(KEYS.resolve),
        couriers=couriers,
        tracking=SimpleNamespace(),
        health_checks=lambda: {"postgres": _ok, "redis": _down},
    )
    return TestClient(create_app(Settings(), container=container))  # type: ignore[arg-type]


def auth(role: str = "courier") -> dict[str, str]:
    return {"Authorization": f"Bearer {KEYS.token(role=role)}"}


def test_missing_token_is_401_in_the_shared_shape(client: TestClient) -> None:
    response = client.get("/courier/me", headers={"X-Request-ID": "req-12345678"})
    assert response.status_code == 401
    assert response.json() == {
        "error": {"code": "unauthorized", "message": "Sign in to continue.", "requestId": "req-12345678"}
    }
    assert response.headers["x-request-id"] == "req-12345678"


def test_a_request_id_is_created_when_missing_or_invalid(client: TestClient) -> None:
    response = client.get("/courier/me", headers={"X-Request-ID": "bad id!"})
    request_id = response.headers["x-request-id"]
    assert request_id != "bad id!"
    assert response.json()["error"]["requestId"] == request_id


def test_wrong_role_is_403(client: TestClient) -> None:
    response = client.get("/courier/me", headers=auth("customer"))
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "forbidden"


def test_courier_overview_is_camel_case(client: TestClient) -> None:
    response = client.get("/courier/me", headers=auth())
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "available"
    assert body["offer"]["distanceMeters"] == 640
    assert body["offer"]["expiresAt"].endswith(".000Z")
    assert body["activeDelivery"] is None
    assert body["today"] == {"completed": 3, "distanceMeters": 8100}


def test_invalid_coordinates_are_422_with_fields(client: TestClient, couriers: FakeCouriers) -> None:
    response = client.post(
        "/courier/location", json={"lat": 123, "lng": 20.4, "heading": 400}, headers=auth()
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_failed"
    assert set(error["fields"]) == {"lat", "heading"}
    assert couriers.locations == []


def test_unknown_fields_are_rejected(client: TestClient) -> None:
    response = client.post("/courier/location", json={"lat": 42.66, "lng": 21.16, "speed": 9}, headers=auth())
    assert response.status_code == 422
    assert "speed" in response.json()["error"]["fields"]


def test_valid_location_is_accepted(client: TestClient, couriers: FakeCouriers) -> None:
    response = client.post(
        "/courier/location", json={"lat": 42.66, "lng": 21.16, "heading": 90}, headers=auth()
    )
    assert response.status_code == 204
    assert couriers.locations == [(GeoPoint(42.66, 21.16), 90)]


def test_malformed_json_is_400(client: TestClient) -> None:
    response = client.post(
        "/courier/location", content=b"{lat:", headers={**auth(), "Content-Type": "application/json"}
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "bad_request"


def test_bad_path_id_is_422(client: TestClient) -> None:
    response = client.post("/courier/deliveries/not-a-uuid/pickup", headers=auth())
    assert response.status_code == 422
    assert "delivery_id" in response.json()["error"]["fields"]


def test_business_errors_keep_their_code(client: TestClient) -> None:
    response = client.post(f"/courier/deliveries/{uuid.uuid4()}/pickup", headers=auth())
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "food_not_ready"


def test_bad_query_parameter_is_422(client: TestClient) -> None:
    response = client.get("/courier/deliveries?scope=everything", headers=auth())
    assert response.status_code == 422
    assert "scope" in response.json()["error"]["fields"]


def test_empty_list_has_the_pagination_shape(client: TestClient) -> None:
    response = client.get("/courier/deliveries?scope=history&pageSize=5", headers=auth())
    assert response.json() == {"items": [], "page": 1, "pageSize": 5, "total": 0}


def test_unknown_route_is_404_in_the_shared_shape(client: TestClient) -> None:
    response = client.get("/nope")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_readiness_reports_each_dependency(client: TestClient) -> None:
    response = client.get("/health/ready")
    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "down"
    assert body["checks"]["postgres"]["status"] == "up"
    assert body["checks"]["redis"]["status"] == "down"
    assert body["checks"]["redis"]["error"] == "connection refused"


def test_liveness_and_metrics(client: TestClient) -> None:
    assert client.get("/health/live").json() == {"status": "up"}
    client.get("/courier/me", headers=auth())
    metrics = client.get("/metrics").text
    assert (
        'http_server_request_duration_seconds_count{method="GET",route="/courier/me",status="200"}' in metrics
    )
    assert "dashly_delivery_offers_total" in metrics


def test_openapi_lists_the_public_routes(client: TestClient) -> None:
    paths = client.get("/openapi.json").json()["paths"]
    assert "/courier/me" in paths
    assert "/deliveries/orders/{order_id}" in paths
    assert "/admin/couriers" in paths
    assert "/health/ready" not in paths
