"""Estimated delivery time.

We have no road network, so the estimate is the straight-line distance stretched by a
detour factor (city streets are never straight), divided by a typical city speed for
the courier's vehicle. While the courier is still heading to the restaurant we add any
time they will wait there until the food is ready.
"""

import math
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum

from delivery.geo import GeoPoint, haversine_m


class Vehicle(StrEnum):
    """How a courier gets around."""

    BICYCLE = "bicycle"
    SCOOTER = "scooter"
    CAR = "car"


# Typical average speeds in the city, including traffic lights and parking.
SPEED_KMH: dict[Vehicle, float] = {
    Vehicle.BICYCLE: 15.0,
    Vehicle.SCOOTER: 25.0,
    Vehicle.CAR: 22.0,
}

# Real routes are longer than a straight line; 1.3 is a common rule of thumb for city grids.
DETOUR_FACTOR = 1.3


def travel_seconds(distance_m: float, vehicle: Vehicle) -> int:
    """Seconds needed to cover a straight-line distance by road with this vehicle."""
    if distance_m <= 0:
        return 0
    metres_per_second = SPEED_KMH[vehicle] * 1000 / 3600
    return math.ceil(distance_m * DETOUR_FACTOR / metres_per_second)


@dataclass(frozen=True, slots=True)
class Leg:
    """Where the courier is in the delivery, and the places that matter for the estimate."""

    pickup: GeoPoint
    dropoff: GeoPoint
    ready_by: datetime
    food_ready: bool
    picked_up: bool


def eta_seconds(now: datetime, courier: GeoPoint | None, vehicle: Vehicle, leg: Leg) -> int:
    """Seconds until the food reaches the customer.

    With no known courier position we assume the courier is at the restaurant, which is
    the best guess right after pickup and errs on the short side otherwise.
    """
    if leg.picked_up:
        start = courier or leg.pickup
        return travel_seconds(haversine_m(start, leg.dropoff), vehicle)

    to_pickup = travel_seconds(haversine_m(courier, leg.pickup), vehicle) if courier else 0
    wait = 0
    if not leg.food_ready:
        arrival = now + timedelta(seconds=to_pickup)
        wait = max(0, math.ceil((leg.ready_by - arrival).total_seconds()))
    to_dropoff = travel_seconds(haversine_m(leg.pickup, leg.dropoff), vehicle)
    return to_pickup + wait + to_dropoff


def estimated_arrival(now: datetime, courier: GeoPoint | None, vehicle: Vehicle, leg: Leg) -> datetime:
    """The moment the food is expected at the customer's door."""
    return now + timedelta(seconds=eta_seconds(now, courier, vehicle, leg))
