'use client';

import type L from 'leaflet';
import { useMemo } from 'react';
import { Marker } from 'react-leaflet';
import type { GeoPoint } from '@/lib/api/types';
import { BaseMap, ClickToPlace, FlyTo, placeIcons } from './leaflet-parts';

export interface PickLocationMapProps {
  value: GeoPoint | null;
  onChange: (point: GeoPoint) => void;
  /** Where to start when nothing is picked yet. */
  center?: GeoPoint;
  icon?: 'destination' | 'restaurant';
}

/** Click or tap to drop a pin; drag the pin to fine-tune it. */
export default function PickLocationMap({
  value,
  onChange,
  center,
  icon = 'destination',
}: PickLocationMapProps) {
  const handlers = useMemo(
    () => ({
      dragend(event: L.DragEndEvent) {
        const { lat, lng } = (event.target as L.Marker).getLatLng();
        onChange({ lat, lng });
      },
    }),
    [onChange],
  );

  return (
    <BaseMap center={value ?? center} zoom={value ? 16 : 13}>
      <ClickToPlace onPick={onChange} />
      <FlyTo point={value} />
      {value ? (
        <Marker
          position={[value.lat, value.lng]}
          icon={placeIcons[icon]}
          draggable
          eventHandlers={handlers}
          title="Pin, drag to adjust"
        />
      ) : null}
    </BaseMap>
  );
}
