'use client';

import { useMemo } from 'react';
import { Marker, Tooltip } from 'react-leaflet';
import type { AdminCourier } from '@/lib/api/types';
import { VEHICLE_LABEL } from '@/lib/orders/status';
import { BaseMap, FitBounds, courierIcon } from './leaflet-parts';

export interface FleetMapProps {
  couriers: AdminCourier[];
}

const STATUS_TONE = { busy: 'live', available: 'idle', offline: 'offline' } as const;
const STATUS_TEXT = { busy: 'On a delivery', available: 'Available', offline: 'Offline' } as const;

/** Every courier with a known position. Dark = delivering, green = free, grey = offline. */
export default function FleetMap({ couriers }: FleetMapProps) {
  const located = couriers.filter((courier) => courier.location);
  const icons = useMemo(
    () => ({
      live: courierIcon('live'),
      idle: courierIcon('idle'),
      offline: courierIcon('offline'),
    }),
    [],
  );
  // Fit when couriers appear or leave, not every time someone moves.
  const fitKey = String(located.length);

  return (
    <BaseMap zoom={12}>
      {located.map((courier) => (
        <Marker
          key={courier.id}
          position={[courier.location!.lat, courier.location!.lng]}
          icon={icons[STATUS_TONE[courier.status]] ?? icons.offline}
        >
          <Tooltip direction="top" offset={[0, -16]}>
            <strong>{courier.name}</strong> · {VEHICLE_LABEL[courier.vehicle] ?? courier.vehicle} ·{' '}
            {STATUS_TEXT[courier.status] ?? courier.status}
          </Tooltip>
        </Marker>
      ))}
      <FitBounds
        points={located.map((courier) => courier.location!)}
        fitKey={fitKey}
        maxZoom={14}
      />
    </BaseMap>
  );
}
