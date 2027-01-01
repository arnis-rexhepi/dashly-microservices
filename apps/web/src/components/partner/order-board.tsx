'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bike, Car, Volume2, VolumeX } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { LiveIndicator } from '@/components/order/live-indicator';
import { useLiveStatus, useLiveTopic } from '@/components/providers/live-provider';
import { ErrorState } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { partnerApi } from '@/lib/api/endpoints';
import type { RestaurantOrder, RestaurantOrderStatus } from '@/lib/api/types';

import { formatMoney } from '@/lib/format/money';
import { formatClock, formatCountdown } from '@/lib/format/time';
import { useNow } from '@/lib/hooks';
import { VEHICLE_LABEL } from '@/lib/orders/status';
import { playChime, unlockSound } from '@/lib/sound';
import { cn, shortId } from '@/lib/utils';
import { AcceptDialog, RejectDialog } from './order-dialogs';
import { usePartnerRestaurant } from './partner-context';
import { Page, PageHeader } from '@/components/layout/page';
import { errorMessage } from '@/lib/api/errors';
import { CountBadge, StatusChip } from '@/components/ui/chip';

const ACTIVE_KEY = ['partner', 'orders', 'active'] as const;
const POLL_SECONDS = 15;

const COLUMNS: { status: RestaurantOrderStatus; title: string; empty: string }[] = [
  { status: 'new', title: 'New', empty: 'New orders land here with a chime.' },
  { status: 'preparing', title: 'Preparing', empty: 'Nothing on the stove.' },
  { status: 'ready', title: 'Ready', empty: 'Packed orders wait here for the courier.' },
  { status: 'picked_up', title: 'On the way', empty: 'Orders leave this column once delivered.' },
];

const SOUND_KEY = 'dashly.partner.sound';
const soundListeners = new Set<() => void>();

function useSoundSetting(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    (listener) => {
      soundListeners.add(listener);
      return () => soundListeners.delete(listener);
    },
    () => window.localStorage.getItem(SOUND_KEY) === 'on',
    () => false,
  );
  const set = (value: boolean) => {
    window.localStorage.setItem(SOUND_KEY, value ? 'on' : 'off');
    if (value) unlockSound();
    soundListeners.forEach((listener) => listener());
  };
  return [on, set];
}

/** The live kitchen board: new orders arrive over the socket and move left to right. */
export function OrderBoard() {
  const restaurant = usePartnerRestaurant();
  const queryClient = useQueryClient();
  const socketDown = useLiveStatus() !== 'open';
  const [soundOn, setSoundOn] = useSoundSetting();
  const [accepting, setAccepting] = useState<RestaurantOrder | null>(null);
  const [rejecting, setRejecting] = useState<RestaurantOrder | null>(null);

  const orders = useQuery({
    queryKey: ACTIVE_KEY,
    queryFn: () => partnerApi.orders('active'),
    refetchInterval: socketDown ? POLL_SECONDS * 1000 : false,
  });

  useLiveTopic(`restaurant:${restaurant.id}`, (event) => {
    if (event.type === 'order.paid') {
      const data = event.data as { customerName?: string; total?: number; currency?: string };
      if (soundOn) playChime();
      toast(`New order${data.customerName ? ` from ${data.customerName}` : ''}`, {
        description: data.total !== undefined ? formatMoney(data.total, data.currency) : undefined,
      });
    }
    void queryClient.invalidateQueries({ queryKey: ['partner', 'orders'] });
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['partner', 'orders'] });

  const accept = useMutation({
    mutationFn: ({ orderId, minutes }: { orderId: string; minutes: number }) =>
      partnerApi.accept(orderId, minutes),
    onSuccess: (_order, { minutes }) => {
      setAccepting(null);
      toast.success(`Accepted. Ready in ${minutes} minutes.`);
    },
    onError: (error) => {
      setAccepting(null);
      toast.error(errorMessage(error));
    },
    onSettled: refresh,
  });

  const reject = useMutation({
    mutationFn: ({ orderId, reason }: { orderId: string; reason: string }) =>
      partnerApi.reject(orderId, reason),
    onSuccess: () => {
      setRejecting(null);
      toast('Order rejected. The customer is refunded automatically.');
    },
    onError: (error) => {
      setRejecting(null);
      toast.error(errorMessage(error));
    },
    onSettled: refresh,
  });

  const ready = useMutation({
    mutationFn: (orderId: string) => partnerApi.ready(orderId),
    onSuccess: () => toast.success('Marked ready. The courier has been told.'),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: refresh,
  });

  return (
    <Page width="full">
      <PageHeader
        title="Orders"
        badge={<LiveIndicator pollSeconds={POLL_SECONDS} />}
        actions={
          <>
            {!restaurant.isAcceptingOrders ? (
              <StatusChip tone="attention">New orders are paused</StatusChip>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={soundOn}
              onClick={() => setSoundOn(!soundOn)}
            >
              {soundOn ? <Volume2 /> : <VolumeX />}
              {soundOn ? 'Sound on' : 'Sound off'}
            </Button>
          </>
        }
      />

      {orders.isPending ? (
        <BoardSkeleton />
      ) : orders.isError ? (
        <ErrorState
          className="mt-6"
          title="The order board did not load"
          error={orders.error}
          onRetry={() => void orders.refetch()}
          retrying={orders.isFetching}
        />
      ) : (
        <div className="mt-5 grid snap-x snap-mandatory auto-cols-[minmax(260px,1fr)] grid-flow-col gap-4 overflow-x-auto pb-4 lg:grid-flow-row lg:grid-cols-4 lg:gap-3">
          {COLUMNS.map((column) => {
            const items = orders.data
              .filter((order) => order.status === column.status)
              .sort((a, b) => a.placedAt.localeCompare(b.placedAt));
            return (
              <section
                key={column.status}
                aria-labelledby={`col-${column.status}`}
                className="snap-start rounded-card bg-sunken/70 p-2.5"
              >
                <div className="flex items-center justify-between px-1.5 pt-1 pb-3">
                  <h2 id={`col-${column.status}`} className="text-sm font-semibold">
                    {column.title}
                  </h2>
                  <CountBadge
                    count={items.length}
                    tone={column.status === 'new' && items.length > 0 ? 'brand' : 'muted'}
                  />
                </div>
                <div className="space-y-2.5">
                  {items.length === 0 ? (
                    <p className="rounded-input border border-dashed border-hairline-strong px-3 py-6 text-center text-caption text-ink-muted">
                      {column.empty}
                    </p>
                  ) : (
                    items.map((order) => (
                      <OrderTicket
                        key={order.orderId}
                        order={order}
                        onAccept={() => setAccepting(order)}
                        onReject={() => setRejecting(order)}
                        onReady={() => ready.mutate(order.orderId)}
                        readyPending={ready.isPending && ready.variables === order.orderId}
                      />
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <AcceptDialog
        order={accepting}
        defaultMinutes={restaurant.prepTimeMinutes}
        pending={accept.isPending}
        onClose={() => setAccepting(null)}
        onAccept={(minutes) => accepting && accept.mutate({ orderId: accepting.orderId, minutes })}
      />
      <RejectDialog
        order={rejecting}
        pending={reject.isPending}
        onClose={() => setRejecting(null)}
        onReject={(reason) => rejecting && reject.mutate({ orderId: rejecting.orderId, reason })}
      />
    </Page>
  );
}

/** One order as a kitchen ticket. */
function OrderTicket({
  order,
  onAccept,
  onReject,
  onReady,
  readyPending,
}: {
  order: RestaurantOrder;
  onAccept: () => void;
  onReject: () => void;
  onReady: () => void;
  readyPending: boolean;
}) {
  const now = useNow(1_000);
  const respondLeft = new Date(order.respondBy).getTime() - now;
  const readyLeft = order.readyBy ? new Date(order.readyBy).getTime() - now : null;
  const urgent = order.status === 'new' && respondLeft < 60_000;
  // Past the deadline the order service cancels and refunds on its own, so stop offering a choice.
  const missed = order.status === 'new' && respondLeft <= 0;
  const VehicleIcon = order.courier?.vehicle === 'car' ? Car : Bike;

  return (
    <article
      aria-label={`Order ${shortId(order.orderId)} for ${order.customerName}`}
      className={cn('rounded-input border bg-surface', urgent ? 'border-brand' : 'border-hairline')}
    >
      <header className="flex items-start justify-between gap-3 border-b border-dashed border-hairline-strong px-3.5 py-3">
        <div className="min-w-0">
          <p className="text-md font-bold">#{shortId(order.orderId)}</p>
          <p className="truncate text-sm">{order.customerName}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-ink-muted tabular-nums">{formatClock(order.placedAt)}</p>
          {order.status === 'new' ? (
            <p
              className={cn(
                'mt-0.5 text-sm font-semibold tabular-nums',
                urgent ? 'text-brand-ink' : 'text-ink',
              )}
              aria-label={`${formatCountdown(respondLeft)} left to respond`}
            >
              {formatCountdown(respondLeft)}
            </p>
          ) : null}
          {order.status === 'preparing' && readyLeft !== null ? (
            <p
              className={cn(
                'mt-0.5 text-sm font-semibold whitespace-nowrap tabular-nums',
                readyLeft < 0 ? 'text-danger' : 'text-ink',
              )}
            >
              <span className="mr-1 text-xs font-normal text-ink-muted">
                {readyLeft < 0 ? 'late' : 'ready in'}
              </span>
              {formatCountdown(Math.abs(readyLeft))}
            </p>
          ) : null}
        </div>
      </header>

      <ul className="space-y-1 px-3.5 py-3 text-caption">
        {order.items.map((item, index) => (
          <li key={`${item.menuItemId}-${index}`}>
            <span className="mr-1.5 font-semibold tabular-nums">{item.quantity}×</span>
            {item.name}
            {item.notes ? (
              <span className="mt-0.5 block rounded bg-warning-soft px-1.5 py-0.5 text-xs text-warning-ink">
                {item.notes}
              </span>
            ) : null}
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-between border-t border-hairline px-3.5 py-2 text-xs text-ink-muted">
        <span className="truncate pr-3">{order.deliveryAddress.line}</span>
        <span className="font-semibold text-ink tabular-nums">
          {formatMoney(order.total, order.currency)}
        </span>
      </div>

      {order.courier && order.status !== 'new' ? (
        <p className="flex items-center gap-2 border-t border-hairline px-3.5 py-2 text-xs">
          <VehicleIcon className="size-3.5 stroke-[1.5] text-ink-muted" aria-hidden="true" />
          {order.courier.name} · {VEHICLE_LABEL[order.courier.vehicle] ?? order.courier.vehicle}
        </p>
      ) : order.status === 'ready' ? (
        <p className="border-t border-hairline px-3.5 py-2 text-xs text-ink-muted">
          Finding a courier…
        </p>
      ) : null}

      {missed ? (
        <p className="border-t border-hairline px-3.5 py-3 text-caption text-ink-muted">
          Time is up. The order is being cancelled and the customer refunded.
        </p>
      ) : order.status === 'new' ? (
        <div className="grid grid-cols-[auto_1fr] gap-2 border-t border-hairline p-2.5">
          <Button variant="secondary" size="lg" onClick={onReject}>
            Reject
          </Button>
          <Button size="lg" onClick={onAccept}>
            Accept
          </Button>
        </div>
      ) : order.status === 'preparing' ? (
        <div className="border-t border-hairline p-2.5">
          <Button
            variant="ink"
            size="lg"
            className="w-full"
            onClick={onReady}
            loading={readyPending}
          >
            Mark ready
          </Button>
        </div>
      ) : null}
    </article>
  );
}

function BoardSkeleton() {
  return (
    <LoadingRegion
      label="Loading orders"
      className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-4 lg:gap-3"
    >
      {[0, 1, 2, 3].map((column) => (
        <div key={column} className="space-y-2.5 rounded-card bg-sunken/70 p-2.5">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-44 rounded-input" />
          {column < 2 ? <Skeleton className="h-36 rounded-input" /> : null}
        </div>
      ))}
    </LoadingRegion>
  );
}
