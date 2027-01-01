"""Movement maths of the courier simulator."""

import random

import pytest

from delivery.eta import Vehicle
from delivery.geo import GeoPoint, bearing_deg, haversine_m
from delivery.simulator.movement import ARRIVAL_RADIUS_M, random_point_near, speed_mps, step_toward

# From the city centre to a customer on Rr. Fehmi Agani, about 755 m away.
START = GeoPoint(42.6629, 21.1655)
TARGET = GeoPoint(42.6571, 21.1607)


def test_speed_matches_the_vehicle() -> None:
    assert speed_mps(Vehicle.SCOOTER) == pytest.approx(25 / 3.6)
    assert speed_mps(Vehicle.BICYCLE, factor=2) == pytest.approx(30 / 3.6)


def test_step_moves_exactly_the_step_length_toward_the_target() -> None:
    move = step_toward(START, TARGET, 100)
    assert not move.arrived
    assert haversine_m(START, move.point) == pytest.approx(100, abs=0.01)
    assert haversine_m(move.point, TARGET) == pytest.approx(haversine_m(START, TARGET) - 100, abs=0.5)
    assert move.heading == pytest.approx(bearing_deg(START, TARGET), abs=0.1)


def test_lands_on_the_target_when_within_reach() -> None:
    move = step_toward(START, TARGET, 10_000)
    assert move.arrived
    assert move.point == TARGET


def test_counts_as_arrived_inside_the_arrival_radius() -> None:
    near = GeoPoint(TARGET.lat + 0.0001, TARGET.lng)  # about 11 m away
    assert haversine_m(near, TARGET) < ARRIVAL_RADIUS_M
    assert step_toward(near, TARGET, 1).arrived


def test_jitter_stays_small_and_progress_continues() -> None:
    rng = random.Random(7)
    position = START
    for _ in range(50):
        move = step_toward(position, TARGET, 20, rng, jitter_m=4)
        # Each step moves about 20 m forward, give or take the 4 m sideways wobble.
        assert haversine_m(position, move.point) <= 20.5
        position = move.point
        if move.arrived:
            break
    assert position == TARGET


def test_repeated_steps_reach_the_target() -> None:
    position, steps = START, 0
    while True:
        move = step_toward(position, TARGET, speed_mps(Vehicle.BICYCLE) * 2)
        position, steps = move.point, steps + 1
        if move.arrived:
            break
    # About 755 m at 15 km/h in 2-second ticks needs about 90 steps.
    assert 82 <= steps <= 96


def test_random_points_stay_within_the_radius() -> None:
    rng = random.Random(42)
    points = [random_point_near(START, 3000, rng) for _ in range(500)]
    assert all(haversine_m(START, p) <= 3000.01 for p in points)
    # Spread over the disc, not bunched in the middle.
    assert sum(haversine_m(START, p) > 1500 for p in points) > 300
