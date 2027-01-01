'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, MapPin, Navigation, Store } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CourierMap } from '@/components/map';
import { useLiveStatus, useLiveTopic } from '@/components/providers/live-provider';
import { useSession } from '@/components/providers/session-provider';
import { ErrorState } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { courierApi } from '@/lib/api/endpoints';
import type { CourierDelivery, CourierMe, CourierOffer, Vehicle } from '@/lib/api/types';

import { formatDistance } from '@/lib/format/money';
import { formatCountdown } from '@/lib/format/time';
import { CITY_CENTER, distanceMeters } from '@/lib/geo';
import { useNow } from '@/lib/hooks';
import { cn, shortId } from '@/lib/utils';
import { useCourierPosition } from './use-courier-position';
import { errorMessage } from '@/lib/api/errors';
import { Stat } from '@/components/ui/stat';
import { VEHICLE_LABEL, VEHICLE_OPTIONS } from '@/lib/orders/status';
import { Page } from '@/components/layout/page';

const ME_KEY = ['courier', 'me'] as const;

/** The courier's main screen: map, online switch, offers and the active delivery. */
export function CourierDashboard() {
  const queryClient = useQueryClient();
  const { user } = useSession();
  const socketDown = useLiveStatus() !== 'open';
  const [simulate, setSimulate] = useState(false);
  // Null until the courier picks one, so the vehicle saved on the server shows first.
  const [vehicleChoice, setVehicleChoice] = useState<Vehicle | null>(null);

  const me = useQuery({
    queryKey: ME_KEY,
    queryFn: courierApi.me,
    // Offers expire after 30 s, so poll quickly when live updates are not arriving.
    refetchInterval: socketDown ? 5_000 : 20_000,
  });

  const online = me.data ? me.data.status !== 'offline' : false;
  const vehicle = vehicleChoice ?? me.data?.vehicle ?? 'bicycle';
  const active = me.data?.activeDelivery ?? null;
  const pickedUp = active?.status === 'picked_up';
  const target = active ? (pickedUp ? active.dropoff.location : active.pickup.location) : null;

  const refreshMe = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: ME_KEY }),
    [queryClient],
  );

  const handleArrived = useCallback(() => {
    setSimulate(false);
    toast(pickedUp ? 'You have arrived at the customer.' : 'You have arrived at the restaurant.');
  }, [pickedUp]);

  const { position, mode, locate, moveManually } = useCourierPosition({
    online,
    initial: me.data?.location ?? null,
    target,
    simulate: simulate && Boolean(active),
    onArrived: handleArrived,
  });

  useLiveTopic(user ? `courier:${user.id}` : null, (event) => {
    if (event.type === 'delivery.courier_offered') {
      const offer = event.data as unknown as CourierOffer;
      queryClient.setQueryData<CourierMe>(ME_KEY, (current) =>
        current ? { ...current, offer } : current,
      );
      navigator.vibrate?.([120, 60, 120]);
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ME_KEY });
  });

  const setOnline = useMutation({
    mutationFn: async (next: boolean) => {
      if (!next) return courierApi.setStatus({ online: false });
      const fix = await locate();
      // The vehicle sets the speed used for offers and arrival times, so it is sent
      // with every shift start.
      return courierApi.setStatus({
        online: true,
        vehicle,
        location: fix ?? position ?? CITY_CENTER,
      });
    },
    onSuccess: (updated, next) => {
      queryClient.setQueryData(ME_KEY, updated);
      if (!next) setSimulate(false);
      toast(next ? 'You are online. Offers nearby will appear here.' : 'You are offline.');
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const respond = useMutation({
    mutationFn: async ({ offer, accept }: { offer: CourierOffer; accept: boolean }) => {
      if (accept) await courierApi.acceptOffer(offer.deliveryId);
      else await courierApi.declineOffer(offer.deliveryId);
    },
    onSuccess: (_result, { accept }) =>
      toast(accept ? 'Accepted. Head to the restaurant.' : 'Offer declined.'),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ME_KEY }),
  });

  const advance = useMutation({
    mutationFn: ({ delivery, step }: { delivery: CourierDelivery; step: 'pickup' | 'deliver' }) =>
      step === 'pickup' ? courierApi.pickUp(delivery.id) : courierApi.deliver(delivery.id),
    onSuccess: (_result, { step }) => {
      setSimulate(false);
      toast.success(
        step === 'pickup' ? 'Picked up. Now to the customer.' : 'Delivered. Nice ride.',
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ME_KEY }),
  });

  if (me.isPending) {
    return (
      <LoadingRegion label="Loading your shift" className="flex flex-1">
        <Skeleton className="flex-1 rounded-none" />
      </LoadingRegion>
    );
  }
  if (me.isError) {
    return (
      <Page width="narrow">
        <ErrorState
          title="Your courier profile did not load"
          error={me.error}
          onRetry={() => void me.refetch()}
          retrying={me.isFetching}
        />
      </Page>
    );
  }

  const data = me.data;
  const offer = data.offer;

  return (
    <div className="relative flex-1 overflow-hidden">
      <div className="absolute inset-0">
        <CourierMap
          self={position}
          pickup={active?.pickup.location ?? offer?.pickup.location ?? null}
          dropoff={active?.dropoff.location ?? offer?.dropoff.location ?? null}
          target={target}
          manual={mode === 'manual' && online && !simulate}
          onManualMove={moveManually}
        />
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex max-h-full flex-col justify-end p-3 sm:p-4 md:right-auto md:w-105">
        <div className="pointer-events-auto max-h-[75dvh] space-y-3 overflow-y-auto">
          {online && mode === 'manual' ? (
            <p className="rounded-input bg-ink/90 px-3 py-2 text-caption text-white">
              Location is off. Drag your marker on the map to show where you are.
            </p>
          ) : null}

          {offer && !active ? (
            <OfferCard
              offer={offer}
              pending={respond.isPending}
              onRespond={(accept) => respond.mutate({ offer, accept })}
              onExpired={refreshMe}
            />
          ) : null}

          {active ? (
            <ActiveDeliveryCard
              delivery={active}
              simulate={simulate}
              onSimulate={setSimulate}
              pending={advance.isPending}
              onPickUp={() => advance.mutate({ delivery: active, step: 'pickup' })}
              onDeliver={() => advance.mutate({ delivery: active, step: 'deliver' })}
            />
          ) : null}

          <section
            aria-label="Status"
            className="rounded-card border border-hairline bg-surface p-4"
          >
            <label className="flex items-center justify-between gap-4">
              <span>
                <span className="block text-xl font-semibold">
                  {online ? (data.status === 'busy' ? 'On a delivery' : 'Online') : 'Offline'}
                </span>
                <span className="block text-caption text-ink-muted">
                  {online
                    ? active
                      ? 'Finish this delivery to get the next offer.'
                      : 'Waiting for an offer nearby.'
                    : 'Go online to receive delivery offers.'}
                </span>
              </span>
              <Switch
                size="lg"
                checked={online}
                disabled={setOnline.isPending || Boolean(active)}
                onCheckedChange={(next) => setOnline.mutate(next)}
                aria-label="Online"
              />
            </label>
            {online ? null : (
              <div className="mt-4 flex items-center justify-between gap-3">
                <span className="text-caption text-ink-muted">Riding today</span>
                <SegmentedControl
                  label="Vehicle"
                  value={vehicle}
                  onValueChange={setVehicleChoice}
                  options={VEHICLE_OPTIONS}
                />
              </div>
            )}
            <div className="mt-4 grid grid-cols-3 border-t border-hairline pt-3 text-center">
              <Stat label="Today" value={data.today.completed} />
              <Stat label="Distance" value={formatDistance(data.today.distanceMeters)} />
              <Stat label="Vehicle" value={VEHICLE_LABEL[vehicle]} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function OfferCard({
  offer,
  pending,
  onRespond,
  onExpired,
}: {
  offer: CourierOffer;
  pending: boolean;
  onRespond: (accept: boolean) => void;
  onExpired: () => void;
}) {
  const now = useNow(250);
  const msLeft = new Date(offer.expiresAt).getTime() - now;
  const share = Math.max(0, Math.min(1, msLeft / 30_000));
  const expired = msLeft <= 0;

  // Once the offer runs out, ask the server what is next (usually: nothing).
  useEffect(() => {
    if (expired) onExpired();
  }, [expired, onExpired]);

  if (expired) return null;

  return (
    <section
      aria-label="New delivery offer"
      role="alertdialog"
      className="animate-rise-in overflow-hidden rounded-card border-2 border-brand bg-surface"
    >
      <div className="h-1.5 bg-brand-soft" aria-hidden="true">
        <div
          className="h-full bg-brand transition-[width] duration-200 ease-linear"
          style={{ width: `${share * 100}%` }}
        />
      </div>
      <div className="p-4">
        <div className="flex items-baseline justify-between">
          <p className="eyebrow text-brand-ink">New offer</p>
          <p
            className="text-lg font-bold tabular-nums"
            aria-label={`${Math.ceil(msLeft / 1000)} seconds left`}
          >
            {formatCountdown(msLeft)}
          </p>
        </div>
        <p className="mt-1 text-2xl font-semibold">{offer.restaurantName}</p>
        <ol className="mt-3 space-y-2 text-md">
          <li className="flex gap-2">
            <Store
              className="mt-0.5 size-4 shrink-0 stroke-[1.5] text-brand-ink"
              aria-hidden="true"
            />
            {offer.pickup.line}
          </li>
          <li className="flex gap-2">
            <MapPin className="mt-0.5 size-4 shrink-0 stroke-[1.5]" aria-hidden="true" />
            {offer.dropoff.line}
          </li>
        </ol>
        {/* Straight-line distances: enough to judge an offer at a glance. */}
        <p className="mt-2 text-sm text-ink-muted">
          {formatDistance(offer.distanceMeters)} to the restaurant ·{' '}
          {formatDistance(distanceMeters(offer.pickup.location, offer.dropoff.location))} to the
          customer
        </p>
        <div className="mt-4 grid grid-cols-[1fr_2fr] gap-2">
          <Button variant="secondary" size="lg" disabled={pending} onClick={() => onRespond(false)}>
            Decline
          </Button>
          <Button size="lg" loading={pending} onClick={() => onRespond(true)}>
            Accept
          </Button>
        </div>
      </div>
    </section>
  );
}

function ActiveDeliveryCard({
  delivery,
  simulate,
  onSimulate,
  pending,
  onPickUp,
  onDeliver,
}: {
  delivery: CourierDelivery;
  simulate: boolean;
  onSimulate: (on: boolean) => void;
  pending: boolean;
  onPickUp: () => void;
  onDeliver: () => void;
}) {
  const pickedUp = delivery.status === 'picked_up';
  const steps = [
    { label: 'Go to the restaurant', detail: delivery.pickup.line, done: pickedUp },
    {
      label: 'Pick up the order',
      detail: !delivery.foodReady
        ? 'The kitchen is still cooking.'
        : `Order #${shortId(delivery.orderId)}`,
      done: pickedUp,
    },
    {
      label: 'Go to the customer',
      detail: [delivery.dropoff.line, delivery.dropoff.notes].filter(Boolean).join(' · '),
      done: false,
    },
    { label: 'Hand it over', detail: 'Mark delivered at the door.', done: false },
  ];
  const currentIndex = pickedUp ? 2 : 0;

  return (
    <section
      aria-label="Active delivery"
      className="rounded-card border border-hairline bg-surface p-4"
    >
      <div className="flex items-baseline justify-between">
        <p className="eyebrow">Active delivery</p>
        <p className="text-xs font-semibold text-ink-muted">#{shortId(delivery.orderId)}</p>
      </div>
      <p className="mt-1 text-xl font-semibold">{delivery.restaurantName}</p>

      <ol className="mt-4 space-y-3">
        {steps.map((step, index) => {
          const current = index === currentIndex || (index === currentIndex + 1 && !step.done);
          return (
            <li
              key={step.label}
              className="flex gap-3"
              aria-current={index === currentIndex ? 'step' : undefined}
            >
              <span
                className={cn(
                  'mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold',
                  step.done
                    ? 'border-ink bg-ink text-white'
                    : current
                      ? 'border-brand text-brand-ink'
                      : 'border-hairline-strong text-ink-muted',
                )}
                aria-hidden="true"
              >
                {step.done ? <Check className="size-3 stroke-[2.5]" /> : index + 1}
              </span>
              <div className={cn(!current && !step.done && 'opacity-60')}>
                <p className="text-md font-semibold">{step.label}</p>
                <p className="text-caption text-ink-muted">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="mt-4 space-y-3">
        {pickedUp ? (
          <Button size="lg" className="w-full" loading={pending} onClick={onDeliver}>
            Delivered
          </Button>
        ) : (
          <Button
            size="lg"
            className="w-full"
            loading={pending}
            onClick={onPickUp}
            disabled={!delivery.foodReady}
          >
            {!delivery.foodReady ? 'Waiting for the kitchen' : 'Picked up'}
          </Button>
        )}
        <label className="flex items-center justify-between gap-3 rounded-input bg-sunken px-3 py-2.5 text-sm">
          <span className="flex items-center gap-2">
            <Navigation className="size-4 stroke-[1.5]" aria-hidden="true" />
            Simulate driving
            <span className="text-xs text-ink-muted">(demo)</span>
          </span>
          <Switch checked={simulate} onCheckedChange={onSimulate} aria-label="Simulate driving" />
        </label>
      </div>
    </section>
  );
}
