'use client';

import dynamic from 'next/dynamic';
import { cn } from '@/lib/utils';

/** Grey placeholder with the map's footprint while Leaflet loads. */
function MapSkeleton({ className }: { className?: string }) {
  return (
    <div
      role="status"
      aria-label="Loading map"
      className={cn('skeleton h-full w-full rounded-none', className)}
    />
  );
}

// Leaflet touches `window` as soon as it loads, so maps render only in the browser.
export const TrackingMap = dynamic(() => import('./tracking-map'), {
  ssr: false,
  loading: () => <MapSkeleton />,
});
export const PickLocationMap = dynamic(() => import('./pick-location-map'), {
  ssr: false,
  loading: () => <MapSkeleton />,
});
export const CourierMap = dynamic(() => import('./courier-map'), {
  ssr: false,
  loading: () => <MapSkeleton />,
});
export const FleetMap = dynamic(() => import('./fleet-map'), {
  ssr: false,
  loading: () => <MapSkeleton />,
});
