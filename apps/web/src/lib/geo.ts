import type { GeoPoint } from '@/lib/api/types';

/** Centre of the demo city, Prishtina (Mother Teresa Boulevard). */
export const CITY_CENTER: GeoPoint = { lat: 42.6629, lng: 21.1655 };

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Straight-line distance in metres between two points. */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Compass bearing from a to b in degrees, 0 = north, 90 = east. */
export function bearing(a: GeoPoint, b: GeoPoint): number {
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** A point part of the way from a to b (0 = a, 1 = b). Fine for city-sized distances. */
export function interpolate(a: GeoPoint, b: GeoPoint, fraction: number): GeoPoint {
  return { lat: a.lat + (b.lat - a.lat) * fraction, lng: a.lng + (b.lng - a.lng) * fraction };
}

/**
 * Moves `meters` along a straight line from `from` toward `to`, stopping at `to`.
 * Used by the courier screen's "simulate driving" switch.
 */
export function stepToward(
  from: GeoPoint,
  to: GeoPoint,
  meters: number,
): { position: GeoPoint; heading: number; arrived: boolean } {
  const remaining = distanceMeters(from, to);
  const heading = bearing(from, to);
  if (remaining <= meters) return { position: to, heading, arrived: true };
  return { position: interpolate(from, to, meters / remaining), heading, arrived: false };
}

/** Quick picks for the checkout map: real Prishtina streets in different neighbourhoods. */
export const QUICK_ADDRESSES: { label: string; line: string; location: GeoPoint }[] = [
  {
    label: 'Qendra',
    line: 'Rr. Agim Ramadani 15, Prishtinë',
    location: { lat: 42.6635, lng: 21.1645 },
  },
  {
    label: 'Dardania',
    line: 'Rr. Rrustem Statovci 30, Prishtinë',
    location: { lat: 42.648, lng: 21.157 },
  },
  {
    label: 'Ulpiana',
    line: 'Rr. Ilir Konushevci 40, Prishtinë',
    location: { lat: 42.6525, lng: 21.169 },
  },
  {
    label: 'Arbëria',
    line: 'Rr. Ahmet Krasniqi 20, Prishtinë',
    location: { lat: 42.6705, lng: 21.156 },
  },
  {
    label: 'Bregu i Diellit',
    line: 'Rr. Imzot Nikë Prela 10, Prishtinë',
    location: { lat: 42.656, lng: 21.181 },
  },
];
