'use client';

import { useQuery } from '@tanstack/react-query';
import { EmptyState, ErrorState } from '@/components/states/states';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { courierApi } from '@/lib/api/endpoints';
import { formatDateTime } from '@/lib/format/time';
import { shortId } from '@/lib/utils';
import { Page, PageHeader } from '@/components/layout/page';
import { deliveryStatusLabel } from '@/lib/orders/status';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

/** Deliveries this courier finished. */
export function CourierHistory() {
  const deliveries = useQuery({
    queryKey: ['courier', 'deliveries', 'history'],
    queryFn: () => courierApi.deliveries('history'),
  });

  return (
    <Page width="narrow">
      <PageHeader title="Your deliveries" />
      <div className="mt-6">
        {deliveries.isPending ? (
          <LoadingRegion label="Loading deliveries" className="space-y-2">
            {[0, 1, 2, 3].map((row) => (
              <Skeleton key={row} className="h-20 w-full rounded-card" />
            ))}
          </LoadingRegion>
        ) : deliveries.isError ? (
          <ErrorState
            title="History did not load"
            error={deliveries.error}
            onRetry={() => void deliveries.refetch()}
            retrying={deliveries.isFetching}
          />
        ) : deliveries.data.length === 0 ? (
          <EmptyState
            title="No deliveries yet"
            description="Go online and accept an offer. Finished trips are listed here."
            action={
              <Button asChild>
                <Link href="/courier">Go to Today</Link>
              </Button>
            }
          />
        ) : (
          <ul className="space-y-2">
            {deliveries.data.map((delivery) => (
              <li key={delivery.id} className="rounded-card border border-hairline bg-surface p-4">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-semibold">{delivery.restaurantName}</p>
                  <p className="text-xs font-semibold text-ink-muted">
                    #{shortId(delivery.orderId)}
                  </p>
                </div>
                <p className="mt-1 text-sm text-ink-muted">→ {delivery.dropoff.line}</p>
                <p className="mt-2 text-xs text-ink-muted">
                  {delivery.deliveredAt
                    ? formatDateTime(delivery.deliveredAt)
                    : deliveryStatusLabel(delivery.status)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Page>
  );
}
