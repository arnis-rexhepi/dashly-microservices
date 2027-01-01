'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { EmptyState, ErrorState, PlateMark } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { ordersApi } from '@/lib/api/endpoints';
import { formatMoney } from '@/lib/format/money';
import { formatDateTime } from '@/lib/format/time';
import { isOrderActive } from '@/lib/orders/status';
import { shortId } from '@/lib/utils';
import { OrderStatusChip } from './order-status-chip';
import { Page, PageHeader } from '@/components/layout/page';

/** The customer's past and current orders, newest first. */
export function OrderHistory() {
  const orders = useQuery({ queryKey: ['orders'], queryFn: ordersApi.list });

  return (
    <Page width="narrow">
      <PageHeader title="Your orders" />

      <div className="mt-8">
        {orders.isPending ? (
          <OrderRowsSkeleton />
        ) : orders.isError ? (
          <ErrorState
            title="Your orders did not load"
            error={orders.error}
            onRetry={() => void orders.refetch()}
            retrying={orders.isFetching}
          />
        ) : orders.data.length === 0 ? (
          <EmptyState
            illustration={<PlateMark />}
            title="No orders yet"
            description="When you order, it shows up here with its live status and receipt."
            action={
              <Button asChild>
                <Link href="/">Find something to eat</Link>
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-hairline overflow-hidden rounded-card border border-hairline bg-surface">
            {orders.data.map((order) => {
              const href =
                order.status === 'pending_payment'
                  ? `/orders/${order.id}/pay`
                  : `/orders/${order.id}`;
              const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
              return (
                <li key={order.id}>
                  <Link
                    href={href}
                    className="flex items-center gap-4 px-4 py-4 transition-colors duration-150 hover:bg-sunken/50 sm:px-5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <p className="font-semibold">{order.restaurantName}</p>
                        <OrderStatusChip status={order.status} />
                      </div>
                      <p className="mt-1 truncate text-caption text-ink-muted">
                        #{shortId(order.id)} · {formatDateTime(order.createdAt)} · {itemCount}{' '}
                        {itemCount === 1 ? 'item' : 'items'}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold tabular-nums">
                        {formatMoney(order.total, order.currency)}
                      </p>
                      {isOrderActive(order.status) ? (
                        <p className="text-xs font-semibold text-brand-ink">
                          {order.status === 'pending_payment' ? 'Pay now' : 'Track'}
                        </p>
                      ) : null}
                    </div>
                    <ChevronRight
                      className="size-4 shrink-0 stroke-[1.5] text-ink-faint"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Page>
  );
}

function OrderRowsSkeleton() {
  return (
    <LoadingRegion
      label="Loading your orders"
      className="divide-y divide-hairline overflow-hidden rounded-card border border-hairline bg-surface"
    >
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className="flex items-center gap-4 px-5 py-4">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-4 w-64" />
          </div>
          <Skeleton className="h-5 w-20" />
        </div>
      ))}
    </LoadingRegion>
  );
}

export function OrderHistorySkeleton() {
  return (
    <Page width="narrow">
      <Skeleton className="h-10 w-56" />
      <div className="mt-8">
        <OrderRowsSkeleton />
      </div>
    </Page>
  );
}
