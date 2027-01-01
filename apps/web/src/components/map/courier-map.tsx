'use client';

import type L from 'leaflet';
import { useMemo } from 'react';
import { Marker, Polyline } from 'react-leaflet';
import type { CourierPosition, GeoPoint } from '@/lib/api/types';
import {
  AnimatedCourierMarker,
  BaseMap,
  FitBounds,
  courierIcon,
  fitKeyOf,
  placeIcons,
  type MapInsets,
} from './leaflet-parts';
import { COLORS } from '@/lib/colors';

/**
 * The courier's cards cover the lower part of the map on phones and a left
 * column on wider screens, so fit the route into what stays visible.
 */
const courierInsets: MapInsets = (size) =>
  size.x >= 768 ? [0, 0, 0, 436] : [0, 0, Math.round(size.y * 0.62), 0];

export interface CourierMapProps {
  self: CourierPosition | null;
  pickup?: GeoPoint | null;
  dropoff?: GeoPoint | null;
  /** The point the courier is heading to now, drawn as a dashed line. */
  target?: GeoPoint | null;
  /** When there is no GPS, the courier drags their own marker. */
  manual?: boolean;
  onManualMove?: (point: GeoPoint) => void;
}

/** The courier's full-screen map. */
export default function CourierMap({
  self,
  pickup,
  dropoff,
  target,
  manual,
  onManualMove,
}: CourierMapProps) {
  const handlers = useMemo(
    () => ({
      dragend(event: L.DragEndEvent) {
        const { lat, lng } = (event.target as L.Marker).getLatLng();
        onManualMove?.({ lat, lng });
      },
    }),
    [onManualMove],
  );
  const icon = useMemo(() => courierIcon('live'), []);

  const points = [self, pickup, dropoff].filter((point): point is CourierPosition =>
    Boolean(point),
  );
  // Refit when the job changes (new pickup or dropoff), not as the courier moves.
  const fitKey = fitKeyOf([pickup, dropoff]) + (self ? '|self' : '');

  return (
    <BaseMap center={self ?? undefined} zoom={15}>
      {pickup ? (
        <Marker position={[pickup.lat, pickup.lng]} icon={placeIcons.restaurant} title="Pickup" />
      ) : null}
      {dropoff ? (
        <Marker
          position={[dropoff.lat, dropoff.lng]}
          icon={placeIcons.destination}
          title="Drop-off"
        />
      ) : null}
      {self && target ? (
        <Polyline
          positions={[
            [self.lat, self.lng],
            [target.lat, target.lng],
          ]}
          pathOptions={{ color: COLORS.ink, weight: 2, dashArray: '4 6', opacity: 0.6 }}
        />
      ) : null}
      {self && manual ? (
        <Marker
          position={[self.lat, self.lng]}
          icon={icon}
          draggable
          eventHandlers={handlers}
          title="You, drag to move"
          zIndexOffset={1000}
        />
      ) : self ? (
        <AnimatedCourierMarker
          position={self}
          heading={self.heading}
          durationMs={1500}
          label="You"
        />
      ) : null}
      <FitBounds points={points} fitKey={fitKey} insets={courierInsets} />
    </BaseMap>
  );
}
