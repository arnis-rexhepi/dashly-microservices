'use client';

import { Marker, Tooltip } from 'react-leaflet';
import type { CourierPosition, GeoPoint } from '@/lib/api/types';
import { AnimatedCourierMarker, BaseMap, FitBounds, fitKeyOf, placeIcons } from './leaflet-parts';

export interface TrackingMapProps {
  restaurant: GeoPoint;
  destination: GeoPoint;
  courier: CourierPosition | null;
  restaurantName: string;
  courierName?: string;
}

/** The customer's live map: restaurant, their door and the courier gliding between them. */
export default function TrackingMap({
  restaurant,
  destination,
  courier,
  restaurantName,
  courierName,
}: TrackingMapProps) {
  // Refit when the courier first appears, not on every move.
  const fitKey = fitKeyOf([restaurant, destination]) + (courier ? '|courier' : '');
  const points = courier ? [restaurant, destination, courier] : [restaurant, destination];

  return (
    <BaseMap center={restaurant}>
      <Marker
        position={[restaurant.lat, restaurant.lng]}
        icon={placeIcons.restaurant}
        title={restaurantName}
      >
        <Tooltip direction="top" offset={[0, -34]}>
          {restaurantName}
        </Tooltip>
      </Marker>
      <Marker
        position={[destination.lat, destination.lng]}
        icon={placeIcons.destination}
        title="Your address"
      >
        <Tooltip direction="top" offset={[0, -34]}>
          Your address
        </Tooltip>
      </Marker>
      {courier ? (
        <AnimatedCourierMarker position={courier} heading={courier.heading} label={courierName} />
      ) : null}
      <FitBounds points={points} fitKey={fitKey} />
    </BaseMap>
  );
}
