'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bike, Car } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { OrderLines, OrderTotals, orderLines } from '@/components/order/order-summary';
import { TrackingMap } from '@/components/map';
import { useLiveStatus, useLiveTopic } from '@/components/providers/live-provider';
import { ErrorState } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { deliveriesApi, ordersApi } from '@/lib/api/endpoints';
import { errorMessage, isApiError } from '@/lib/api/errors';
import type { LocationUpdatedData, Order, OrderDelivery } from '@/lib/api/types';

import { formatMoney } from '@/lib/format/money';
import { formatClock, formatEta } from '@/lib/format/time';
import { useNow } from '@/lib/hooks';
import {
  CANCELLATION_TEXT,
  COURIER_VISIBLE_STATUSES,
  VEHICLE_LABEL,
  canCustomerCancel,
  isOrderActive,
} from '@/lib/orders/status';
import { shortId } from '@/lib/utils';
import { LiveIndicator } from './live-indicator';
import { OrderStatusChip } from './order-status-chip';
import { OrderTimeline } from './order-timeline';
import { Alert } from '@/components/ui/alert';
import { Page } from '@/components/layout/page';

const POLL_SECONDS = 10;

/** Headline for each status, written the way a person would say it. */
const HEADLINE: Record<Order['status'], string> = {
  pending_payment: 'Waiting for your payment',
  paid: 'Waiting for the kitchen to confirm',
  preparing: 'The kitchen is cooking',
  ready_for_pickup: 'Packed and waiting for the courier',
  picked_up: 'Your courier is on the way',
  delivered: 'Delivered. Prijatno!',
  cancelled: 'This order was cancelled',
};

/** Live tracking for one order: status, timeline, map and courier. */
export function TrackingView({ orderId }: { orderId: string }) {
  const queryClient = useQueryClient();
  const liveStatus = useLiveStatus();
  const socketDown = liveStatus !== 'open';
  const now = useNow(30_000);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const order = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => ordersApi.get(orderId),
    // Poll only while the live connection is down and the order is still moving.
    refetchInterval: (query) =>
      socketDown && query.state.data && isOrderActive(query.state.data.status)
        ? POLL_SECONDS * 1000
        : false,
  });

  const status = order.data?.status;
  const deliveryExpected =
    status !== undefined && (COURIER_VISIBLE_STATUSES.includes(status) || status === 'delivered');

  const delivery = useQuery({
    queryKey: ['delivery', orderId],
    // Before a courier is found there is no delivery yet; that is not an error.
    queryFn: async (): Promise<OrderDelivery | null> => {
      try {
        return await deliveriesApi.forOrder(orderId);
      } catch (error) {
        if (isApiError(error) && error.status === 404) return null;
        throw error;
      }
    },
    enabled: deliveryExpected,
    refetchInterval: socketDown && status === 'picked_up' ? 5_000 : false,
  });

  useLiveTopic(`order:${orderId}`, (event) => {
    if (event.type === 'delivery.location_updated') {
      const data = event.data as unknown as LocationUpdatedData;
      queryClient.setQueryData<OrderDelivery | null>(['delivery', orderId], (current) =>
        current
          ? {
              ...current,
              courierLocation: { ...data.location, heading: data.heading },
              etaSeconds: data.etaSeconds ?? current.etaSeconds,
            }
          : current,
      );
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
    if (event.type.startsWith('delivery.')) {
      void queryClient.invalidateQueries({ queryKey: ['delivery', orderId] });
    }
  });

  const cancel = useMutation({
    mutationFn: () => ordersApi.cancel(orderId),
    onSuccess: (updated) => {
      queryClient.setQueryData(['order', orderId], updated);
      setConfirmCancel(false);
      toast('Order cancelled. Any payment will be refunded automatically.');
    },
    onError: (error) => {
      setConfirmCancel(false);
      toast.error(errorMessage(error));
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
    },
  });

  if (order.isPending) return <TrackingSkeleton />;
  if (order.isError) {
    const missing =
      isApiError(order.error) && (order.error.status === 404 || order.error.status === 403);
    return (
      <Page width="narrow">
        <ErrorState
          title={missing ? 'We could not find this order' : 'Your order did not load'}
          error={order.error}
          onRetry={missing ? undefined : () => void order.refetch()}
          retrying={order.isFetching}
        />
      </Page>
    );
  }

  const data = order.data;
  const courierInfo = delivery.data?.courier ?? data.courier;
  const etaIso =
    delivery.data?.etaSeconds != null && data.status === 'picked_up'
      ? new Date(now + delivery.data.etaSeconds * 1000).toISOString()
      : (delivery.data?.estimatedDeliveryAt ?? data.estimatedDeliveryAt);
  const VehicleIcon = courierInfo?.vehicle === 'car' ? Car : Bike;

  return (
    <div className="mx-auto max-w-7xl px-0 sm:px-6 sm:py-8">
      <div className="grid lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-8">
        <div className="order-2 px-4 py-6 sm:px-0 lg:order-1 lg:py-0">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-ink-muted">
              Order {shortId(data.id)} · {data.restaurantName}
            </p>
            {isOrderActive(data.status) ? <LiveIndicator pollSeconds={POLL_SECONDS} /> : null}
          </div>
          <h1 className="mt-3 text-3xl font-bold">{HEADLINE[data.status]}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <OrderStatusChip status={data.status} />
            {etaIso && isOrderActive(data.status) && data.status !== 'pending_payment' ? (
              <p className="text-sm text-ink-muted">
                Arriving around{' '}
                <strong className="font-semibold text-ink tabular-nums">
                  {formatClock(etaIso)}
                </strong>{' '}
                · {formatEta(etaIso, now)}
              </p>
            ) : null}
          </div>

          {data.status === 'pending_payment' ? (
            <Alert tone="warning" className="mt-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <p className="flex-1 font-semibold">
                  The restaurant starts once your payment goes through.
                </p>
                <Button asChild size="sm">
                  <Link href={`/orders/${data.id}/pay`}>Complete payment</Link>
                </Button>
              </div>
            </Alert>
          ) : null}

          {data.status === 'cancelled' && data.cancellationReason ? (
            <p className="mt-4 text-sm text-ink-muted">
              {CANCELLATION_TEXT[data.cancellationReason]}
            </p>
          ) : null}

          <section aria-labelledby="progress-heading" className="mt-8">
            <h2 id="progress-heading" className="mb-4 text-lg font-bold">
              Progress
            </h2>
            <OrderTimeline order={data} />
          </section>

          {courierInfo ? (
            <section
              aria-label="Your courier"
              className="mt-8 flex items-center gap-4 rounded-card bg-ink p-4 text-white"
            >
              <span className="grid size-12 place-items-center rounded-full bg-brand-strong">
                <VehicleIcon className="size-5 stroke-[2]" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{courierInfo.name}</p>
                <p className="text-caption text-white/65">
                  {VEHICLE_LABEL[courierInfo.vehicle] ?? courierInfo.vehicle} · Dashly courier
                </p>
              </div>
            </section>
          ) : null}

          <section aria-labelledby="summary-heading" className="mt-8">
            <h2 id="summary-heading" className="mb-3 text-lg font-bold">
              Your order
            </h2>
            <OrderLines lines={orderLines(data.items)} currency={data.currency} />
            <div className="py-4">
              <OrderTotals totals={data} />
            </div>
            <p className="text-sm text-ink-muted">
              Delivering to <span className="text-ink">{data.deliveryAddress.line}</span>
              {data.deliveryAddress.notes ? ` · ${data.deliveryAddress.notes}` : ''}
            </p>
          </section>

          {canCustomerCancel(data.status) ? (
            <div className="mt-8 border-t border-hairline pt-6">
              <Button variant="danger-outline" onClick={() => setConfirmCancel(true)}>
                Cancel order
              </Button>
              <p className="mt-2 text-xs text-ink-muted">
                You can cancel until the kitchen accepts. Paid orders are refunded in full.
              </p>
            </div>
          ) : null}

          {data.status === 'delivered' || data.status === 'cancelled' ? (
            <Button asChild variant="secondary" className="mt-8">
              <Link href="/">Order something else</Link>
            </Button>
          ) : null}
        </div>

        <div className="order-1 h-64 border-b border-hairline sm:h-80 sm:overflow-hidden sm:rounded-card sm:border lg:order-2 lg:sticky lg:top-24 lg:h-[calc(100dvh-8rem)]">
          <TrackingMap
            restaurant={(delivery.data?.pickup ?? data.pickupAddress).location}
            destination={data.deliveryAddress.location}
            courier={
              COURIER_VISIBLE_STATUSES.includes(data.status)
                ? (delivery.data?.courierLocation ?? null)
                : null
            }
            restaurantName={data.restaurantName}
            courierName={courierInfo?.name}
          />
        </div>
      </div>

      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel this order?"
        description={
          data.status === 'paid'
            ? `The restaurant has not started yet. We will refund ${formatMoney(data.total, data.currency)} to your card.`
            : 'Nothing has been charged yet.'
        }
        confirmLabel="Cancel order"
        cancelLabel="Keep order"
        destructive
        loading={cancel.isPending}
        onConfirm={() => cancel.mutate()}
      />
    </div>
  );
}

export function TrackingSkeleton() {
  return (
    <LoadingRegion label="Loading your order" className="mx-auto max-w-7xl sm:px-6 sm:py-8">
      <div className="grid lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-8">
        <div className="order-2 space-y-4 px-4 py-6 sm:px-0 lg:order-1 lg:py-0">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-9 w-80" />
          <Skeleton className="h-6 w-40" />
          <div className="space-y-5 pt-6">
            {[0, 1, 2, 3, 4].map((row) => (
              <div key={row} className="flex gap-4">
                <Skeleton className="size-6 rounded-full" />
                <Skeleton className="h-4 w-40" />
              </div>
            ))}
          </div>
        </div>
        <Skeleton className="order-1 h-64 rounded-none sm:h-80 sm:rounded-card lg:order-2 lg:h-[calc(100dvh-8rem)]" />
      </div>
    </LoadingRegion>
  );
}
