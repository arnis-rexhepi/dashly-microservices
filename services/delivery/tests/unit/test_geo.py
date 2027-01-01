"""Distance, direction and destination maths."""

import math

import pytest

from delivery.geo import GeoPoint, bearing_deg, destination, haversine_m

PRISHTINA_CENTER = GeoPoint(42.6629, 21.1655)


def test_distance_to_itself_is_zero() -> None:
    assert haversine_m(PRISHTINA_CENTER, PRISHTINA_CENTER) == 0


def test_known_city_distance() -> None:
    # Paris to London is about 343.5 km.
    paris, london = GeoPoint(48.8566, 2.3522), GeoPoint(51.5074, -0.1278)
    assert haversine_m(paris, london) == pytest.approx(343_500, rel=0.005)


def test_one_degree_of_latitude_is_about_111_km() -> None:
    assert haversine_m(GeoPoint(44, 20), GeoPoint(45, 20)) == pytest.approx(111_195, rel=0.001)


def test_distance_is_symmetric() -> None:
    a, b = GeoPoint(42.6608, 21.1641), GeoPoint(42.6571, 21.1607)
    assert haversine_m(a, b) == pytest.approx(haversine_m(b, a))


@pytest.mark.parametrize(
    ("target", "expected"),
    [
        (GeoPoint(43.0, 21.1655), 0),
        (GeoPoint(42.6629, 21.7), 90),
        (GeoPoint(42.0, 21.1655), 180),
        (GeoPoint(42.6629, 20.6), 270),
    ],
)
def test_bearing_points_the_right_way(target: GeoPoint, expected: float) -> None:
    assert bearing_deg(PRISHTINA_CENTER, target) == pytest.approx(expected, abs=0.5)


@pytest.mark.parametrize("bearing", [0, 45, 133.7, 270, 359])
def test_destination_round_trip(bearing: float) -> None:
    end = destination(PRISHTINA_CENTER, bearing, 1500)
    assert haversine_m(PRISHTINA_CENTER, end) == pytest.approx(1500, abs=0.01)
    # Compare angles on the circle, so 359.99 and 0 count as equal.
    difference = (bearing_deg(PRISHTINA_CENTER, end) - bearing + 180) % 360 - 180
    assert abs(difference) < 0.1


def test_destination_wraps_longitude() -> None:
    end = destination(GeoPoint(0, 179.999), 90, 1000)
    assert -180 <= end.lng < 180
    assert math.isclose(end.lng, -179.992, abs_tol=0.001)


@pytest.mark.parametrize(("lat", "lng"), [(91, 0), (-91, 0), (0, 181), (0, -181)])
def test_rejects_impossible_coordinates(lat: float, lng: float) -> None:
    with pytest.raises(ValueError, match="out of range"):
        GeoPoint(lat, lng)
