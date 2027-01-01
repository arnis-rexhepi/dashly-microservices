'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MapPin, Tag as TagIcon, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { PickLocationMap } from '@/components/map';
import { EmptyState, ErrorState } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { Field, describedBy } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { ordersApi } from '@/lib/api/endpoints';
import { errorMessage, isApiError } from '@/lib/api/errors';
import type { GeoPoint, OrderInput } from '@/lib/api/types';
import { amountBelowMinimum, cartSubtotal } from '@/lib/cart/cart-rules';
import { clearCart, useCart } from '@/lib/cart/cart-store';
import { applyFieldErrors } from '@/lib/forms';
import { formatMoney } from '@/lib/format/money';
import { QUICK_ADDRESSES } from '@/lib/geo';
import { attemptFor, type OrderAttempt } from '@/lib/orders/idempotency';
import { cn } from '@/lib/utils';
import { OrderLines, OrderTotals } from '@/components/order/order-summary';
import { Page, PageHeader } from '@/components/layout/page';
import { Alert } from '@/components/ui/alert';

const ADDRESS_KEY = 'dashly.address';

const addressSchema = z.object({
  line: z
    .string()
    .trim()
    .min(3, 'Enter the street and number, like “Njegoševa 31”.')
    .max(200, 'Keep the address under 200 characters.'),
  notes: z.string().trim().max(300, 'Keep notes under 300 characters.'),
});

type AddressForm = z.infer<typeof addressSchema>;

interface SavedAddress {
  line: string;
  notes: string;
  location: GeoPoint;
}

function loadSavedAddress(): SavedAddress | null {
  if (typeof window === 'undefined') return null;
  try {
    const value = JSON.parse(
      window.localStorage.getItem(ADDRESS_KEY) ?? 'null',
    ) as SavedAddress | null;
    return value && typeof value.location?.lat === 'number' ? value : null;
  } catch {
    return null;
  }
}

/** Checkout: where to deliver, promo code, live totals and placing the order. */
export function CheckoutView() {
  const router = useRouter();
  const cart = useCart();
  const [saved] = useState(loadSavedAddress);
  const [location, setLocation] = useState<GeoPoint | null>(saved?.location ?? null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [promoInput, setPromoInput] = useState('');
  const [promoError, setPromoError] = useState<string | null>(null);
  const [appliedPromo, setAppliedPromo] = useState<string | null>(null);
  const attempt = useRef<OrderAttempt | null>(null);

  const form = useForm<AddressForm>({
    resolver: zodResolver(addressSchema),
    defaultValues: { line: saved?.line ?? '', notes: saved?.notes ?? '' },
  });
  const { register, handleSubmit, setValue, setError, formState } = form;

  const items = useMemo(
    () =>
      cart.lines.map((line) => ({
        menuItemId: line.menuItemId,
        quantity: line.quantity,
        ...(line.notes ? { notes: line.notes } : {}),
      })),
    [cart.lines],
  );

  const quoteInput = useCallback(
    (promoCode: string | null): OrderInput | null => {
      if (!cart.restaurant || !location) return null;
      return {
        restaurantId: cart.restaurant.id,
        items,
        // The street line does not change the price, so the quote can run before it is typed.
        deliveryAddress: { line: 'Pinned location', location },
        ...(promoCode ? { promoCode } : {}),
      };
    },
    [cart.restaurant, items, location],
  );

  const currentQuoteInput = quoteInput(appliedPromo);
  const quote = useQuery({
    queryKey: ['quote', currentQuoteInput],
    queryFn: ({ signal }) => ordersApi.quote(currentQuoteInput!, signal),
    enabled: currentQuoteInput !== null,
    staleTime: 30_000,
  });

  const applyPromo = useMutation({
    mutationFn: (code: string) => {
      const input = quoteInput(code);
      if (!input) throw new Error('Pick your address first');
      return ordersApi.quote(input);
    },
    onSuccess: (_quote, code) => {
      setAppliedPromo(code);
      setPromoError(null);
      toast.success(`${code} applied`);
    },
    onError: (error) => {
      setPromoError(
        isApiError(error)
          ? (error.fields.promoCode ?? error.message)
          : 'Pick your delivery address first, then apply the code.',
      );
    },
  });

  const placeOrder = useMutation({
    mutationFn: ({ input, key }: { input: OrderInput; key: string }) =>
      ordersApi.create(input, key),
    onSuccess: (order, { input }) => {
      window.localStorage.setItem(
        ADDRESS_KEY,
        JSON.stringify({
          line: input.deliveryAddress.line,
          notes: input.deliveryAddress.notes ?? '',
          location: input.deliveryAddress.location,
        }),
      );
      attempt.current = null;
      clearCart();
      router.push(`/orders/${order.id}/pay`);
    },
    onError: (error) => {
      const shown = applyFieldErrors(
        error,
        setError,
        {
          'deliveryAddress.line': 'line',
          'deliveryAddress.notes': 'notes',
        },
        ['line', 'notes'],
      );
      if (isApiError(error) && error.fields.promoCode) {
        setAppliedPromo(null);
        setPromoError(error.fields.promoCode);
      }
      if (!shown) toast.error(errorMessage(error));
    },
  });

  const pickLocation = useCallback((point: GeoPoint) => {
    setLocation(point);
    setLocationError(null);
  }, []);

  if (!cart.restaurant || cart.lines.length === 0) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20">
        <EmptyState
          title="Your bag is empty"
          description="Pick a restaurant, add a few dishes and come back here to order."
          action={
            <Button asChild>
              <Link href="/">Browse restaurants</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const restaurant = cart.restaurant;
  const belowMinimum = amountBelowMinimum(cart);

  const submitOrder = (values: AddressForm) => {
    if (!location) {
      setLocationError('Drop a pin on the map so the courier can find you.');
      return;
    }
    const input: OrderInput = {
      restaurantId: restaurant.id,
      items,
      deliveryAddress: {
        line: values.line,
        location,
        ...(values.notes ? { notes: values.notes } : {}),
      },
      ...(appliedPromo ? { promoCode: appliedPromo } : {}),
    };
    attempt.current = attemptFor(attempt.current, input);
    placeOrder.mutate({ input, key: attempt.current.key });
  };

  const quoteBlocked = quote.isError && isApiError(quote.error) && quote.error.status === 422;

  return (
    <Page width="wide">
      <PageHeader eyebrow="Checkout" title="Almost there" />

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px]">
        <form
          id="checkout-form"
          onSubmit={(event) => void handleSubmit(submitOrder)(event)}
          noValidate
          className="space-y-10"
        >
          <section aria-labelledby="address-heading">
            <StepHeading id="address-heading" step={1}>
              Where should we bring it?
            </StepHeading>

            <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Quick addresses">
              {QUICK_ADDRESSES.map((address) => (
                <Button
                  key={address.label}
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    pickLocation(address.location);
                    setValue('line', address.line, { shouldValidate: true });
                  }}
                >
                  <MapPin className="text-ink-muted" aria-hidden="true" />
                  {address.label}
                </Button>
              ))}
            </div>

            <div
              className={cn(
                'mt-4 h-72 overflow-hidden rounded-card border sm:h-80',
                locationError ? 'border-danger' : 'border-hairline',
              )}
            >
              <PickLocationMap value={location} onChange={pickLocation} />
            </div>
            <p
              className={cn('mt-2 text-caption', locationError ? 'text-danger' : 'text-ink-muted')}
              role={locationError ? 'alert' : undefined}
            >
              {locationError ??
                (location
                  ? 'Pin set. Drag it if it is not quite on your door.'
                  : 'Tap the map to drop a pin, or pick a neighbourhood above.')}
            </p>

            <div className="mt-6 grid gap-5 sm:grid-cols-2">
              <Field
                label="Street and number"
                htmlFor="line"
                error={formState.errors.line?.message}
                className="sm:col-span-2"
              >
                <Input
                  id="line"
                  autoComplete="street-address"
                  placeholder="Rr. Fehmi Agani 20, Prishtinë"
                  {...register('line')}
                  {...describedBy('line', formState.errors.line?.message)}
                />
              </Field>
              <Field
                label="Notes for the courier"
                htmlFor="notes"
                optional
                error={formState.errors.notes?.message}
                hint="Floor, doorbell name, gate code."
                className="sm:col-span-2"
              >
                <Textarea
                  id="notes"
                  rows={2}
                  placeholder="Second floor, ring twice"
                  {...register('notes')}
                  {...describedBy('notes', formState.errors.notes?.message, true)}
                />
              </Field>
            </div>
          </section>

          <section aria-labelledby="promo-heading">
            <StepHeading id="promo-heading" step={2}>
              Promo code
            </StepHeading>
            {appliedPromo ? (
              <div className="mt-4 flex items-center justify-between gap-3 rounded-input border border-success/30 bg-success-soft px-4 py-3 text-sm text-success">
                <span className="inline-flex items-center gap-2">
                  <TagIcon className="size-4 stroke-[1.5]" aria-hidden="true" />
                  <strong className="font-semibold tracking-wide">{appliedPromo}</strong> applied
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove promo code"
                  onClick={() => setAppliedPromo(null)}
                >
                  <X />
                </Button>
              </div>
            ) : (
              <div className="mt-4 flex max-w-md gap-2">
                <div className="flex-1">
                  <label htmlFor="promo" className="sr-only">
                    Promo code
                  </label>
                  <Input
                    id="promo"
                    value={promoInput}
                    onChange={(event) => {
                      setPromoInput(event.target.value.toUpperCase());
                      setPromoError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        if (promoInput.trim()) applyPromo.mutate(promoInput.trim());
                      }
                    }}
                    placeholder="WELCOME10"
                    maxLength={32}
                    className="font-semibold tracking-wide uppercase placeholder:normal-case placeholder:tracking-normal"
                    {...describedBy('promo', promoError ?? undefined, true)}
                  />
                </div>
                <Button
                  variant="secondary"
                  onClick={() => applyPromo.mutate(promoInput.trim())}
                  disabled={!promoInput.trim()}
                  loading={applyPromo.isPending}
                >
                  Apply
                </Button>
              </div>
            )}
            {promoError ? (
              <p id="promo-error" role="alert" className="mt-2 text-caption text-danger">
                {promoError}
              </p>
            ) : !appliedPromo ? (
              <p id="promo-hint" className="mt-2 text-caption text-ink-muted">
                First order? WELCOME10 takes 10% off the food.
              </p>
            ) : null}
          </section>

          <section aria-labelledby="payment-heading">
            <StepHeading id="payment-heading" step={3}>
              Payment
            </StepHeading>
            <p className="mt-3 max-w-lg text-sm text-ink-muted">
              You pay by card on the next screen. The restaurant starts cooking once the payment
              goes through, and you will have 15 minutes to complete it.
            </p>
          </section>
        </form>

        <aside aria-labelledby="summary-heading" className="lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-card border border-hairline bg-surface p-5">
            <p className="eyebrow">Order from</p>
            <h2 id="summary-heading" className="mt-1 text-xl font-bold">
              {restaurant.name}
            </h2>

            <OrderLines
              lines={cart.lines.map((line) => ({
                key: line.key,
                quantity: line.quantity,
                name: line.name,
                total: line.unitPrice * line.quantity,
              }))}
              currency={restaurant.currency}
              className="mt-4"
            />

            <div className="py-4" aria-live="polite">
              {!location ? (
                <p className="text-sm text-ink-muted">
                  Food comes to {formatMoney(cartSubtotal(cart), restaurant.currency)}. Drop your
                  pin to see delivery and the final total.
                </p>
              ) : quote.isPending ? (
                <LoadingRegion label="Calculating your total" className="space-y-2">
                  {[0, 1, 2].map((row) => (
                    <div key={row} className="flex justify-between">
                      <Skeleton className="h-4 w-20" />
                      <Skeleton className="h-4 w-16" />
                    </div>
                  ))}
                  <Skeleton className="mt-3 h-7 w-full" />
                </LoadingRegion>
              ) : quote.isError ? (
                quoteBlocked ? (
                  <Alert>
                    <p>{errorMessage(quote.error)}</p>
                    <Link
                      href={`/r/${restaurant.slug}`}
                      className="mt-1.5 inline-block font-semibold underline underline-offset-4"
                    >
                      Back to the menu
                    </Link>
                  </Alert>
                ) : (
                  <ErrorState
                    compact
                    title="We could not price your order"
                    error={quote.error}
                    onRetry={() => void quote.refetch()}
                    retrying={quote.isFetching}
                  />
                )
              ) : (
                <OrderTotals totals={quote.data} />
              )}
            </div>

            {belowMinimum > 0 ? (
              <p className="mb-3 text-caption text-warning-ink">
                Add {formatMoney(belowMinimum, restaurant.currency)} more to reach the minimum.
              </p>
            ) : null}

            <Button
              type="submit"
              form="checkout-form"
              size="lg"
              className="w-full"
              loading={placeOrder.isPending}
              disabled={belowMinimum > 0 || quoteBlocked}
            >
              {placeOrder.isPending ? 'Placing your order' : 'Place order and pay'}
            </Button>
            <p className="mt-3 text-center text-xs text-ink-muted">
              Test mode: no real card is charged.
            </p>
          </div>
        </aside>
      </div>
    </Page>
  );
}

/** Same layout as checkout while the session is restored. */
export function CheckoutSkeleton() {
  return (
    <LoadingRegion label="Loading checkout">
      <Page width="wide">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="mt-3 h-10 w-64" />
        <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-4">
            <Skeleton className="h-6 w-56" />
            <Skeleton className="h-80 w-full rounded-card" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-96 rounded-card" />
        </div>
      </Page>
    </LoadingRegion>
  );
}

/** A numbered heading for one step of checkout. */
function StepHeading({
  id,
  step,
  children,
}: {
  id: string;
  step: number;
  children: React.ReactNode;
}) {
  return (
    <h2 id={id} className="flex items-center gap-2.5 text-xl font-bold">
      <span
        aria-hidden="true"
        className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-caption font-semibold text-white"
      >
        {step}
      </span>
      {children}
    </h2>
  );
}
