"""Estimated delivery time rules."""

from datetime import timedelta

import pytest

from delivery.eta import DETOUR_FACTOR, Leg, Vehicle, estimated_arrival, eta_seconds, travel_seconds
from delivery.geo import GeoPoint, haversine_m
from tests.factories import NOW

PICKUP = GeoPoint(42.6608, 21.1641)
DROPOFF = GeoPoint(42.6571, 21.1607)


def leg(**overrides: object) -> Leg:
    values: dict[str, object] = {
        "pickup": PICKUP,
        "dropoff": DROPOFF,
        "ready_by": NOW,
        "food_ready": False,
        "picked_up": False,
    }
    values.update(overrides)
    return Leg(**values)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("vehicle", "kmh"),
    [(Vehicle.BICYCLE, 15), (Vehicle.SCOOTER, 25), (Vehicle.CAR, 22)],
)
def test_travel_time_uses_vehicle_speed_and_detour(vehicle: Vehicle, kmh: float) -> None:
    # 1 km straight line is 1.3 km by road.
    expected = 1000 * DETOUR_FACTOR / (kmh / 3.6)
    assert travel_seconds(1000, vehicle) == pytest.approx(expected, abs=1)


def test_scooter_is_faster_than_car_which_is_faster_than_bicycle() -> None:
    times = {v: travel_seconds(3000, v) for v in Vehicle}
    assert times[Vehicle.SCOOTER] < times[Vehicle.CAR] < times[Vehicle.BICYCLE]


@pytest.mark.parametrize("distance", [0, -5])
def test_no_distance_takes_no_time(distance: float) -> None:
    assert travel_seconds(distance, Vehicle.CAR) == 0


def test_after_pickup_only_the_ride_to_the_customer_counts() -> None:
    courier = GeoPoint(42.6596, 21.1615)
    seconds = eta_seconds(
        NOW, courier, Vehicle.SCOOTER, leg(picked_up=True, ready_by=NOW + timedelta(hours=1))
    )
    assert seconds == travel_seconds(haversine_m(courier, DROPOFF), Vehicle.SCOOTER)


def test_waits_at_the_restaurant_until_the_food_is_ready() -> None:
    # The courier is already at the restaurant; the food needs 10 more minutes.
    seconds = eta_seconds(NOW, PICKUP, Vehicle.BICYCLE, leg(ready_by=NOW + timedelta(minutes=10)))
    ride = travel_seconds(haversine_m(PICKUP, DROPOFF), Vehicle.BICYCLE)
    assert seconds == 600 + ride


def test_no_wait_when_the_courier_arrives_after_the_food_is_ready() -> None:
    far_away = GeoPoint(42.6493, 21.1585)
    to_pickup = travel_seconds(haversine_m(far_away, PICKUP), Vehicle.BICYCLE)
    ride = travel_seconds(haversine_m(PICKUP, DROPOFF), Vehicle.BICYCLE)
    seconds = eta_seconds(NOW, far_away, Vehicle.BICYCLE, leg(ready_by=NOW + timedelta(seconds=10)))
    assert seconds == to_pickup + ride


def test_no_wait_when_the_restaurant_marked_the_food_ready() -> None:
    seconds = eta_seconds(
        NOW, PICKUP, Vehicle.CAR, leg(food_ready=True, ready_by=NOW + timedelta(minutes=30))
    )
    assert seconds == travel_seconds(haversine_m(PICKUP, DROPOFF), Vehicle.CAR)


def test_unknown_courier_position_assumes_the_restaurant() -> None:
    assert eta_seconds(NOW, None, Vehicle.CAR, leg()) == eta_seconds(NOW, PICKUP, Vehicle.CAR, leg())


def test_estimated_arrival_adds_the_eta_to_now() -> None:
    arrival = estimated_arrival(NOW, PICKUP, Vehicle.CAR, leg(food_ready=True))
    assert arrival == NOW + timedelta(seconds=eta_seconds(NOW, PICKUP, Vehicle.CAR, leg(food_ready=True)))
