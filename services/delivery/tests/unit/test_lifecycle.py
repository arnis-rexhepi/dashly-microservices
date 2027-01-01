"""Who may answer offers, pick up and deliver, and when."""

import uuid
from datetime import timedelta

import pytest

from delivery.errors import AppError
from delivery.lifecycle import check_deliver, check_offer_answer, check_pickup, release_offer
from delivery.models import Delivery, DeliveryStatus
from tests.factories import NOW, make_delivery

ME, OTHER = uuid.uuid4(), uuid.uuid4()


def offered_to(courier: uuid.UUID, expires_in: float = 20) -> Delivery:
    return make_delivery(
        status=DeliveryStatus.OFFERED.value,
        offered_courier_id=courier,
        offer_expires_at=NOW + timedelta(seconds=expires_in),
        offers_made=1,
    )


def code_of(exc: pytest.ExceptionInfo[AppError]) -> tuple[int, str]:
    return exc.value.status, exc.value.code


def test_the_offered_courier_may_answer_before_expiry() -> None:
    check_offer_answer(offered_to(ME), ME, NOW)


def test_a_stranger_cannot_answer_someone_elses_offer() -> None:
    with pytest.raises(AppError) as exc:
        check_offer_answer(offered_to(OTHER), ME, NOW)
    assert code_of(exc) == (403, "forbidden")


def test_an_expired_offer_cannot_be_answered() -> None:
    with pytest.raises(AppError) as exc:
        check_offer_answer(offered_to(ME, expires_in=0), ME, NOW)
    assert code_of(exc) == (409, "offer_expired")


def test_a_courier_who_declined_gets_offer_expired_not_forbidden() -> None:
    delivery = offered_to(OTHER)
    delivery.declined_courier_ids = [ME]
    with pytest.raises(AppError) as exc:
        check_offer_answer(delivery, ME, NOW)
    assert code_of(exc) == (409, "offer_expired")


def test_release_offer_remembers_who_declined_and_restarts_the_search() -> None:
    delivery = offered_to(ME)
    release_offer(delivery, ME, declined=True)
    assert delivery.status == DeliveryStatus.SEARCHING
    assert delivery.offered_courier_id is None
    assert delivery.offer_expires_at is None
    assert delivery.declined_courier_ids == [ME]
    assert delivery.skipped_courier_ids == {ME}


def test_release_offer_on_timeout_records_an_expiry() -> None:
    delivery = offered_to(ME)
    release_offer(delivery, ME, declined=False)
    assert delivery.expired_courier_ids == [ME]
    assert delivery.declined_courier_ids == []


def assigned(**overrides: object) -> Delivery:
    values: dict[str, object] = {
        "status": DeliveryStatus.ASSIGNED.value,
        "courier_id": ME,
        "food_ready": True,
    }
    values.update(overrides)
    return make_delivery(**values)


def test_pickup_when_ready() -> None:
    check_pickup(assigned(), ME)


def test_pickup_before_the_food_is_ready_is_refused() -> None:
    with pytest.raises(AppError) as exc:
        check_pickup(assigned(food_ready=False), ME)
    assert code_of(exc) == (409, "food_not_ready")


def test_only_the_assigned_courier_picks_up() -> None:
    with pytest.raises(AppError) as exc:
        check_pickup(assigned(), OTHER)
    assert code_of(exc) == (403, "forbidden")


def test_cannot_pick_up_twice() -> None:
    with pytest.raises(AppError) as exc:
        check_pickup(assigned(status=DeliveryStatus.PICKED_UP.value), ME)
    assert code_of(exc) == (409, "invalid_status")


def test_deliver_after_pickup() -> None:
    check_deliver(assigned(status=DeliveryStatus.PICKED_UP.value), ME)


def test_cannot_deliver_before_pickup() -> None:
    with pytest.raises(AppError) as exc:
        check_deliver(assigned(), ME)
    assert code_of(exc) == (409, "invalid_status")


def test_only_the_assigned_courier_delivers() -> None:
    with pytest.raises(AppError) as exc:
        check_deliver(assigned(status=DeliveryStatus.PICKED_UP.value), OTHER)
    assert code_of(exc) == (403, "forbidden")
