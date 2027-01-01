'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type { GeoPoint } from '@/lib/api/types';
import { useRuntimeConfig } from '@/lib/config/runtime-context';
import { CITY_CENTER } from '@/lib/geo';
import { cn } from '@/lib/utils';
import { COLORS } from '@/lib/colors';

/**
 * Building blocks shared by every map. This file imports Leaflet, which needs
 * `window`, so it is only ever loaded in the browser (see ./index.tsx).
 */

/** A Leaflet map with Dashly's tiles and controls. */
export function BaseMap({
  center = CITY_CENTER,
  zoom = 13,
  className,
  children,
  interactive = true,
}: {
  center?: GeoPoint;
  zoom?: number;
  className?: string;
  children?: React.ReactNode;
  interactive?: boolean;
}) {
  const { mapTiles } = useRuntimeConfig();
  return (
    <MapContainer
      center={[center.lat, center.lng]}
      zoom={zoom}
      className={cn('h-full w-full', mapTiles.muted && 'dashly-map-muted', className)}
      scrollWheelZoom={false}
      zoomControl={interactive}
      dragging={interactive}
      attributionControl
    >
      <TileLayer
        url={mapTiles.url}
        attribution={mapTiles.attribution}
        subdomains="abcd"
        maxZoom={19}
      />
      {children}
    </MapContainer>
  );
}

function pinHtml(fill: string, inner: string): string {
  return `<svg width="30" height="38" viewBox="0 0 30 38" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M15 37s12-12.1 12-22A12 12 0 0 0 3 15c0 9.9 12 22 12 22z" fill="${fill}" stroke="${COLORS.white}" stroke-width="2"/>
    ${inner}
  </svg>`;
}

/** Map pins for places: the restaurant in brand, the delivery address in ink. */
export const placeIcons = {
  restaurant: L.divIcon({
    className: 'dashly-marker',
    html: pinHtml(
      COLORS.brand,
      '<path d="M11 9v5a2 2 0 0 0 2 2v5M13 9v4M15 9v5M19 9c-1.5 1-2 3-2 6h2v6" stroke="#FFFFFF" stroke-width="1.5" fill="none" stroke-linecap="round"/>',
    ),
    iconSize: [30, 38],
    iconAnchor: [15, 37],
  }),
  destination: L.divIcon({
    className: 'dashly-marker',
    html: pinHtml(
      COLORS.ink,
      '<path d="M10 15.5 15 11l5 4.5V21h-10z" fill="none" stroke="#FFFFFF" stroke-width="1.5" stroke-linejoin="round"/>',
    ),
    iconSize: [30, 38],
    iconAnchor: [15, 37],
  }),
};

function courierHtml(tone: 'live' | 'idle' | 'offline'): string {
  const fill = tone === 'live' ? COLORS.ink : tone === 'idle' ? COLORS.success : COLORS.inkFaint;
  return `<div class="dashly-courier" style="width:34px;height:34px;display:grid;place-items:center;">
    <div class="dashly-courier-arrow" style="width:34px;height:34px;border-radius:9999px;background:${fill};border:2.5px solid ${COLORS.white};display:grid;place-items:center;transition:transform 300ms ease;">
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1.5 12 12 7 9.5 2 12z" fill="${COLORS.white}"/></svg>
    </div>
  </div>`;
}

/** A round courier marker whose arrow points where the courier is heading. */
export function courierIcon(tone: 'live' | 'idle' | 'offline' = 'live'): L.DivIcon {
  return L.divIcon({
    className: 'dashly-marker',
    html: courierHtml(tone),
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

function rotateArrow(marker: L.Marker, heading: number | undefined) {
  const arrow = marker.getElement()?.querySelector<HTMLElement>('.dashly-courier-arrow');
  if (arrow && heading !== undefined) arrow.style.transform = `rotate(${heading}deg)`;
}

/**
 * The courier on the map. Location updates arrive every couple of seconds, so
 * the marker glides from the old position to the new one instead of jumping.
 */
export function AnimatedCourierMarker({
  position,
  heading,
  durationMs = 1800,
  tone = 'live',
  label,
}: {
  position: GeoPoint;
  heading?: number;
  durationMs?: number;
  tone?: 'live' | 'idle' | 'offline';
  label?: string;
}) {
  const map = useMap();
  const markerRef = useRef<L.Marker | null>(null);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    const marker = L.marker([position.lat, position.lng], {
      icon: courierIcon(tone),
      zIndexOffset: 1000,
      keyboard: false,
      title: label,
    }).addTo(map);
    markerRef.current = marker;
    return () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      marker.remove();
      markerRef.current = null;
    };
    // The marker is created once; position changes are animated below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, tone, label]);

  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    rotateArrow(marker, heading);

    const from = marker.getLatLng();
    const to = L.latLng(position.lat, position.lng);
    if (from.equals(to)) return;

    const start = performance.now();
    const step = (time: number) => {
      const t = Math.min(1, (time - start) / durationMs);
      const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      marker.setLatLng([
        from.lat + (to.lat - from.lat) * eased,
        from.lng + (to.lng - from.lng) * eased,
      ]);
      if (t < 1) frameRef.current = requestAnimationFrame(step);
    };
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(step);
  }, [position.lat, position.lng, heading, durationMs]);

  return null;
}

/**
 * Zooms the map so every point is visible. It refits only when `fitKey`
 * changes, so a moving courier does not make the map jump around.
 */
/** Pixels of the map hidden behind floating panels, as [top, right, bottom, left]. */
export type MapInsets = (size: L.Point) => [number, number, number, number];

export function FitBounds({
  points,
  fitKey,
  maxZoom = 16,
  insets,
}: {
  points: GeoPoint[];
  fitKey: string;
  maxZoom?: number;
  /** Keeps the points clear of cards that float over the map. */
  insets?: MapInsets;
}) {
  const map = useMap();
  const pointsRef = useRef(points);
  const insetsRef = useRef(insets);
  useEffect(() => {
    pointsRef.current = points;
    insetsRef.current = insets;
  });

  useEffect(() => {
    const current = pointsRef.current;
    if (current.length === 0) return;
    if (current.length === 1) {
      map.setView([current[0]!.lat, current[0]!.lng], Math.min(maxZoom, 15));
      return;
    }
    const bounds = L.latLngBounds(
      current.map((point) => [point.lat, point.lng] as [number, number]),
    );
    const [top, right, bottom, left] = insetsRef.current?.(map.getSize()) ?? [0, 0, 0, 0];
    map.fitBounds(bounds, {
      paddingTopLeft: [left + 48, top + 48],
      paddingBottomRight: [right + 48, bottom + 48],
      maxZoom,
    });
  }, [map, fitKey, maxZoom]);

  return null;
}

/** Calls `onPick` with the point a person clicks or taps on the map. */
export function ClickToPlace({ onPick }: { onPick: (point: GeoPoint) => void }) {
  useMapEvents({
    click(event) {
      onPick({ lat: event.latlng.lat, lng: event.latlng.lng });
    },
  });
  return null;
}

/** Moves the map smoothly to `point` whenever it changes. */
export function FlyTo({ point, zoom = 16 }: { point: GeoPoint | null; zoom?: number }) {
  const map = useMap();
  const key = point ? `${point.lat.toFixed(5)},${point.lng.toFixed(5)}` : '';
  const pointRef = useRef(point);
  useEffect(() => {
    pointRef.current = point;
  });
  useEffect(() => {
    const current = pointRef.current;
    if (!current) return;
    const target = L.latLng(current.lat, current.lng);
    if (!map.getBounds().pad(-0.2).contains(target))
      map.flyTo(target, Math.max(map.getZoom(), zoom), { duration: 0.6 });
  }, [map, key, zoom]);
  return null;
}

/** A key built from points, rounded so tiny GPS jitter does not count as a change. */
export function fitKeyOf(points: (GeoPoint | null | undefined)[]): string {
  return points
    .map((point) => (point ? `${point.lat.toFixed(3)},${point.lng.toFixed(3)}` : '-'))
    .join('|');
}
