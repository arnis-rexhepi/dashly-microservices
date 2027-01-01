"""Small geography helpers on a spherical Earth. Accurate to well under 1 % at city scale."""

import math
from dataclasses import dataclass

EARTH_RADIUS_M = 6_371_008.8


@dataclass(frozen=True, slots=True)
class GeoPoint:
    """A position in degrees (WGS 84)."""

    lat: float
    lng: float

    def __post_init__(self) -> None:
        if not (-90 <= self.lat <= 90) or not (-180 <= self.lng <= 180):
            raise ValueError(f"coordinates out of range: {self.lat}, {self.lng}")


def haversine_m(a: GeoPoint, b: GeoPoint) -> float:
    """Great-circle distance between two points, in metres."""
    lat1, lat2 = math.radians(a.lat), math.radians(b.lat)
    dlat = lat2 - lat1
    dlng = math.radians(b.lng - a.lng)
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlng / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(h)))


def bearing_deg(a: GeoPoint, b: GeoPoint) -> float:
    """Compass direction from `a` to `b`: 0 is north, 90 east, in [0, 360)."""
    lat1, lat2 = math.radians(a.lat), math.radians(b.lat)
    dlng = math.radians(b.lng - a.lng)
    x = math.sin(dlng) * math.cos(lat2)
    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(dlng)
    return math.degrees(math.atan2(x, y)) % 360


def destination(start: GeoPoint, bearing: float, distance_m: float) -> GeoPoint:
    """The point reached by travelling `distance_m` from `start` in the direction `bearing`."""
    angular = distance_m / EARTH_RADIUS_M
    theta = math.radians(bearing)
    lat1, lng1 = math.radians(start.lat), math.radians(start.lng)
    lat2 = math.asin(
        math.sin(lat1) * math.cos(angular) + math.cos(lat1) * math.sin(angular) * math.cos(theta)
    )
    lng2 = lng1 + math.atan2(
        math.sin(theta) * math.sin(angular) * math.cos(lat1),
        math.cos(angular) - math.sin(lat1) * math.sin(lat2),
    )
    # Wrap the longitude back into [-180, 180).
    lng = (math.degrees(lng2) + 540) % 360 - 180
    return GeoPoint(math.degrees(lat2), lng)
