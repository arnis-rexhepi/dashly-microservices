"""Movement maths for the bots.

Bots drive in a straight line with a little sideways jitter, which looks believable on
the map. Following real streets would need a routing engine such as OSRM with a map
of Prishtina; that is out of scope for a simulator.
"""

import math
import random
from dataclasses import dataclass

from delivery.eta import SPEED_KMH, Vehicle
from delivery.geo import GeoPoint, bearing_deg, destination, haversine_m

# Close enough to the door to count as "arrived".
ARRIVAL_RADIUS_M = 25.0
# Idle couriers drift slowly instead of racing around.
IDLE_SPEED_SHARE = 0.35


@dataclass(frozen=True, slots=True)
class Move:
    """The result of one movement step."""

    point: GeoPoint
    heading: float
    arrived: bool


def speed_mps(vehicle: Vehicle, factor: float = 1.0) -> float:
    """Metres per second for a vehicle, scaled by `factor`."""
    return SPEED_KMH[vehicle] * 1000 / 3600 * factor


def random_point_near(center: GeoPoint, radius_m: float, rng: random.Random) -> GeoPoint:
    """A random point within `radius_m` of `center`, spread evenly over the disc."""
    # sqrt keeps the density even; without it points bunch up near the centre.
    distance = radius_m * math.sqrt(rng.random())
    return destination(center, rng.uniform(0, 360), distance)


def step_toward(
    current: GeoPoint,
    target: GeoPoint,
    max_step_m: float,
    rng: random.Random | None = None,
    jitter_m: float = 0.0,
) -> Move:
    """Moves from `current` toward `target` by at most `max_step_m` metres.

    Lands exactly on the target when it is within reach. Otherwise a small sideways
    jitter (at most `jitter_m`) makes the track look less like a ruler line.
    """
    remaining = haversine_m(current, target)
    heading = bearing_deg(current, target) if remaining > 0 else 0.0
    if remaining <= max(max_step_m, ARRIVAL_RADIUS_M):
        return Move(point=target, heading=round(heading, 1), arrived=True)
    point = destination(current, heading, max_step_m)
    if rng is not None and jitter_m > 0:
        point = destination(point, (heading + 90) % 360, rng.uniform(-jitter_m, jitter_m))
    return Move(point=point, heading=round(heading, 1), arrived=False)
