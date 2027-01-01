"""The whole delivery life cycle against real Postgres and Redis, checking the outbox rows it writes."""

import json
import uuid
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import select

from delivery import repositories as repo
from delivery.auth import AuthUser
from delivery.clock import utcnow
from delivery.container import Container
from delivery.contracts import ContractValidator
from delivery.dispatcher import Dispatcher
from delivery.errors import AppError
from delivery.eta import Vehicle
from delivery.geo import GeoPoint
from delivery.matching import MatchingRules
from delivery.messaging.consumer import DuplicateMessageError, IncomingMessage
from delivery.models import CourierStatus, DeliveryStatus, OutboxRow
from tests.factories import example
from tests.integration.infra import requires_infra

pytestmark = requires_infra

# About 45 m from the restaurant in the shared assignment_requested example (Rr. Garibaldi 8).
NEAR_PICKUP = GeoPoint(42.6604, 21.1641)


def courier_user(name: str = "Arben Berisha") -> AuthUser:
    return AuthUser(id=uuid.uuid4(), email="courier@dashly.test", name=name, role="courier")


def message(validator: ContractValidator, name: str, order_id: uuid.UUID, **data: Any) -> IncomingMessage:
    """A consumed message built from the contract example, for a given order."""
    doc = example(name)
    doc["id"] = str(uuid.uuid4())
    doc["data"]["orderId"] = str(order_id)
    doc["data"].update(data)
    return IncomingMessage(envelope=validator.validate(json.dumps(doc).encode()), attempt=0)


async def outbox_rows(c: Container) -> list[OutboxRow]:
    async with c.sessions() as session:
        return list((await session.execute(select(OutboxRow).order_by(OutboxRow.created_at))).scalars())


async def go_online(
    c: Container, user: AuthUser, point: GeoPoint, vehicle: Vehicle = Vehicle.SCOOTER
) -> None:
    await c.couriers.set_status(user, online=True, location=point, vehicle=vehicle)


async def test_assignment_offer_accept_pickup_deliver(container: Container) -> None:
    c = container
    order_id = uuid.uuid4()
    ready_by = (utcnow() + timedelta(minutes=10)).isoformat()
    await c.handlers.handle(message(c.validator, "delivery.assignment_requested", order_id, readyBy=ready_by))

    # The same command again (a redelivery) changes nothing.
    first = message(c.validator, "delivery.assignment_requested", order_id, readyBy=ready_by)
    await c.handlers.handle(first)
    with pytest.raises(DuplicateMessageError):
        await c.handlers.handle(first)

    arben = courier_user()
    await go_online(c, arben, GeoPoint(42.6629, 21.1655))
    await c.dispatcher.tick()

    me = await c.couriers.overview(arben)
    assert me.offer is not None
    assert me.offer.order_id == order_id
    delivery_id = me.offer.id

    accepted = await c.couriers.accept(arben, delivery_id)
    assert accepted.delivery.status == DeliveryStatus.ASSIGNED
    assert (await c.couriers.overview(arben)).courier.status == CourierStatus.BUSY

    with pytest.raises(AppError) as not_ready:
        await c.couriers.pickup(arben, delivery_id)
    assert not_ready.value.code == "food_not_ready"

    await c.handlers.handle(message(c.validator, "restaurant.order_ready", order_id))
    picked = await c.couriers.pickup(arben, delivery_id)
    assert picked.delivery.status == DeliveryStatus.PICKED_UP
    eta = await c.couriers.update_location(arben, GeoPoint(42.6596, 21.1615), 120.0)
    assert eta is not None and eta > 0

    done = await c.couriers.deliver(arben, delivery_id)
    assert done.delivery.status == DeliveryStatus.DELIVERED
    after = await c.couriers.overview(arben)
    assert after.courier.status == CourierStatus.AVAILABLE
    assert after.today.completed == 1

    rows = await outbox_rows(c)
    assert [r.routing_key for r in rows] == [
        "delivery.courier_offered.v1",
        "delivery.courier_assigned.v1",
        "delivery.picked_up.v1",
        "delivery.delivered.v1",
    ]
    for row in rows:
        envelope = c.validator.validate(json.dumps(row.payload).encode())
        assert envelope.correlation_id == str(order_id)
        assert envelope.data["deliveryId"] == str(delivery_id)
        assert row.published_at is None


async def test_declined_offer_goes_to_the_next_nearest_courier(container: Container) -> None:
    c = container
    order_id = uuid.uuid4()
    await c.handlers.handle(message(c.validator, "delivery.assignment_requested", order_id))
    near, far = courier_user("Near"), courier_user("Far")
    await go_online(c, near, NEAR_PICKUP)
    await go_online(c, far, GeoPoint(42.6493, 21.1585))

    await c.dispatcher.tick()
    offer = (await c.couriers.overview(near)).offer
    assert offer is not None
    assert (await c.couriers.overview(far)).offer is None

    await c.couriers.decline(near, offer.id)
    await c.dispatcher.tick()
    assert (await c.couriers.overview(far)).offer is not None
    # The courier who declined is never asked again, even when the next one lets it expire.
    assert (await c.couriers.overview(near)).offer is None

    with pytest.raises(AppError) as exc:
        await c.couriers.accept(near, offer.id)
    assert exc.value.code == "offer_expired"


async def test_expired_offers_and_giving_up_publish_no_courier_found(container: Container) -> None:
    c = container
    order_id = uuid.uuid4()
    await c.handlers.handle(message(c.validator, "delivery.assignment_requested", order_id))
    lone = courier_user()
    await go_online(c, lone, NEAR_PICKUP)

    # Offers that expire at once, and only one offer allowed.
    impatient = Dispatcher(
        c.sessions, c.locations, c.outbox, MatchingRules(offer_timeout=timedelta(0), max_offers=1)
    )
    await impatient.tick()  # offer to the only courier
    await impatient.tick()  # it expired; one offer was the limit, so the search fails

    async with c.sessions() as session:
        delivery = await repo.get_delivery_by_order(session, order_id)
    assert delivery is not None
    assert delivery.status == DeliveryStatus.FAILED
    assert delivery.expired_courier_ids == [lone.id]

    keys = [r.routing_key for r in await outbox_rows(c)]
    assert keys[-1] == "delivery.no_courier_found.v1"


async def test_cancelled_order_frees_the_courier(container: Container) -> None:
    c = container
    order_id = uuid.uuid4()
    await c.handlers.handle(message(c.validator, "delivery.assignment_requested", order_id))
    rider = courier_user()
    await go_online(c, rider, NEAR_PICKUP)
    await c.dispatcher.tick()
    offer = (await c.couriers.overview(rider)).offer
    assert offer is not None
    await c.couriers.accept(rider, offer.id)

    await c.handlers.handle(message(c.validator, "order.cancelled", order_id))
    me = await c.couriers.overview(rider)
    assert me.active is None
    assert me.courier.status == CourierStatus.AVAILABLE


async def test_news_that_arrives_before_the_delivery_is_kept(container: Container) -> None:
    c = container
    ready_first, cancelled_first = uuid.uuid4(), uuid.uuid4()
    await c.handlers.handle(message(c.validator, "restaurant.order_ready", ready_first))
    await c.handlers.handle(message(c.validator, "order.cancelled", cancelled_first))
    await c.handlers.handle(message(c.validator, "delivery.assignment_requested", ready_first))
    await c.handlers.handle(message(c.validator, "delivery.assignment_requested", cancelled_first))

    async with c.sessions() as session:
        ready = await repo.get_delivery_by_order(session, ready_first)
        cancelled = await repo.get_delivery_by_order(session, cancelled_first)
    assert ready is not None and ready.food_ready and ready.status == DeliveryStatus.SEARCHING
    assert cancelled is not None and cancelled.status == DeliveryStatus.CANCELLED


async def test_customer_sees_their_delivery_and_others_do_not(container: Container) -> None:
    c = container
    order_id = uuid.uuid4()
    await c.handlers.handle(message(c.validator, "delivery.assignment_requested", order_id))
    async with c.sessions() as session:
        delivery = await repo.get_delivery_by_order(session, order_id)
    assert delivery is not None
    owner = AuthUser(id=delivery.customer_id, email="c@dashly.test", name="C", role="customer")
    stranger = AuthUser(id=uuid.uuid4(), email="s@dashly.test", name="S", role="customer")
    admin = AuthUser(id=uuid.uuid4(), email="a@dashly.test", name="A", role="admin")

    assert (await c.tracking.for_order(owner, order_id)).delivery.id == delivery.id
    assert (await c.tracking.for_order(admin, order_id)).delivery.id == delivery.id
    with pytest.raises(AppError) as exc:
        await c.tracking.for_order(stranger, order_id)
    # The same answer as for an order that does not exist, so ids cannot be probed.
    assert (exc.value.status, exc.value.code) == (404, "not_found")
