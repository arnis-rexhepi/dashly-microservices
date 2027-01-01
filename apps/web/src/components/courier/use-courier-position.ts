'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { courierApi } from '@/lib/api/endpoints';
import type { CourierPosition, GeoPoint } from '@/lib/api/types';
import { distanceMeters, stepToward } from '@/lib/geo';

/** How far the simulated courier moves per tick. Faster than real life so demos stay short. */
const SIMULATION_STEP_METERS = 90;
const SIMULATION_TICK_MS = 2_000;
/** With real GPS, send at most one update this often. */
const GPS_SEND_INTERVAL_MS = 5_000;

export type PositionMode = 'gps' | 'manual';

/**
 * Where the courier is, and how that position reaches the server:
 * - "gps": follows the browser's geolocation and sends updates every few seconds;
 * - "manual": no GPS permission, so the courier drags their own pin;
 * - simulation: moves in a straight line toward `target` and sends every 2 s.
 */
export function useCourierPosition({
  online,
  initial,
  target,
  simulate,
  onArrived,
}: {
  online: boolean;
  initial: CourierPosition | null;
  target: GeoPoint | null;
  simulate: boolean;
  onArrived: () => void;
}) {
  const [position, setPosition] = useState<CourierPosition | null>(null);
  const [mode, setMode] = useState<PositionMode>('gps');
  const current = position ?? initial;
  const currentRef = useRef(current);
  const lastSentRef = useRef(0);

  useEffect(() => {
    currentRef.current = current;
  });

  const send = useCallback((point: CourierPosition) => {
    lastSentRef.current = Date.now();
    void courierApi.sendLocation(point).catch(() => {
      // A missed update is fine: the next one follows in a few seconds.
    });
  }, []);

  /** Asks the browser for a first fix; falls back to manual mode when refused. */
  const locate = useCallback(
    () =>
      new Promise<GeoPoint | null>((resolve) => {
        if (!('geolocation' in navigator)) {
          setMode('manual');
          resolve(null);
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (fix) => {
            const point = { lat: fix.coords.latitude, lng: fix.coords.longitude };
            setMode('gps');
            setPosition(point);
            resolve(point);
          },
          () => {
            setMode('manual');
            resolve(null);
          },
          { enableHighAccuracy: true, timeout: 8_000, maximumAge: 30_000 },
        );
      }),
    [],
  );

  // Follow real GPS while online, unless the simulation is driving.
  useEffect(() => {
    if (!online || mode !== 'gps' || simulate || !('geolocation' in navigator)) return;
    const watch = navigator.geolocation.watchPosition(
      (fix) => {
        const point: CourierPosition = {
          lat: fix.coords.latitude,
          lng: fix.coords.longitude,
          ...(fix.coords.heading !== null && !Number.isNaN(fix.coords.heading)
            ? { heading: fix.coords.heading }
            : {}),
        };
        setPosition(point);
        if (Date.now() - lastSentRef.current >= GPS_SEND_INTERVAL_MS) send(point);
      },
      () => setMode('manual'),
      { enableHighAccuracy: true, maximumAge: 5_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [online, mode, simulate, send]);

  // Drive toward the target in a straight line.
  const onArrivedRef = useRef(onArrived);
  useEffect(() => {
    onArrivedRef.current = onArrived;
  });
  useEffect(() => {
    if (!online || !simulate || !target) return;
    const timer = setInterval(() => {
      const from = currentRef.current;
      if (!from) return;
      const step = stepToward(from, target, SIMULATION_STEP_METERS);
      const next = { ...step.position, heading: Math.round(step.heading) };
      currentRef.current = next;
      setPosition(next);
      send(next);
      if (step.arrived) onArrivedRef.current();
    }, SIMULATION_TICK_MS);
    return () => clearInterval(timer);
  }, [online, simulate, target, send]);

  /** The courier dragged their pin in manual mode. */
  const moveManually = useCallback(
    (point: GeoPoint) => {
      const previous = currentRef.current;
      const moved = previous ? distanceMeters(previous, point) : Infinity;
      setPosition(point);
      if (moved > 5) send(point);
    },
    [send],
  );

  return { position: current, mode, locate, moveManually };
}
