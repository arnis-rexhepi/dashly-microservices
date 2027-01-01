"""Who may see an order's delivery, checked without a database."""

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any, cast

import pytest

from delivery import repositories as repo
from delivery.auth import AuthUser
from delivery.db import SessionFactory
from delivery.errors import AppError
from delivery.locations import LocationStore
from delivery.models import Delivery
from delivery.services.tracking import TrackingService
from tests.factories import make_delivery


class FakeSession:
    """Just enough of AsyncSession for `transaction()`."""

    @asynccontextmanager
    async def begin(self) -> AsyncIterator[None]:
        yield


@asynccontextmanager
async def fake_sessions() -> AsyncIterator[FakeSession]:
    yield FakeSession()


def service_with(monkeypatch: pytest.MonkeyPatch, delivery: Delivery | None) -> TrackingService:
    async def get_delivery_by_order(*_args: Any, **_kwargs: Any) -> Delivery | None:
        return delivery

    monkeypatch.setattr(repo, "get_delivery_by_order", get_delivery_by_order)
    return TrackingService(cast(SessionFactory, fake_sessions), cast(LocationStore, None))


def user(role: str, user_id: uuid.UUID | None = None) -> AuthUser:
    return AuthUser(id=user_id or uuid.uuid4(), email="u@dashly.test", name="U", role=role)


async def test_the_customer_sees_their_delivery(monkeypatch: pytest.MonkeyPatch) -> None:
    delivery = make_delivery()
    tracking = service_with(monkeypatch, delivery)
    seen = await tracking.for_order(user("customer", delivery.customer_id), delivery.order_id)
    assert seen.delivery is delivery


async def test_an_admin_sees_any_delivery(monkeypatch: pytest.MonkeyPatch) -> None:
    delivery = make_delivery()
    tracking = service_with(monkeypatch, delivery)
    assert (await tracking.for_order(user("admin"), delivery.order_id)).delivery is delivery


async def test_another_customers_order_looks_like_a_missing_one(monkeypatch: pytest.MonkeyPatch) -> None:
    delivery = make_delivery()
    with pytest.raises(AppError) as theirs:
        await service_with(monkeypatch, delivery).for_order(user("customer"), delivery.order_id)
    with pytest.raises(AppError) as missing:
        await service_with(monkeypatch, None).for_order(user("customer"), uuid.uuid4())
    assert (theirs.value.status, theirs.value.code) == (404, "not_found")
    assert theirs.value.message == missing.value.message
