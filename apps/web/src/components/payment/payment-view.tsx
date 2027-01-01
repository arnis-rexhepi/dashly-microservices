'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { OrderLines, OrderTotals, orderLines } from '@/components/order/order-summary';
import { useLiveTopic } from '@/components/providers/live-provider';
import { useSession } from '@/components/providers/session-provider';
import { EmptyState, ErrorState } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { ordersApi, paymentsApi } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/errors';
import { formatMoney } from '@/lib/format/money';
import { formatCountdown } from '@/lib/format/time';
import { useNow } from '@/lib/hooks';
import { CANCELLATION_TEXT } from '@/lib/orders/status';
import { shortId } from '@/lib/utils';
import { FakeCardPanel } from './fake-card';
import { StripePayment } from './stripe-payment';
import { Page, PageHeader } from '@/components/layout/page';
import { Alert } from '@/components/ui/alert';

const isNotFound = (error: unknown) => isApiError(error) && error.status === 404;

/** Pay for an order with the fake provider or Stripe, before the payment deadline. */
export function PaymentView({ orderId }: { orderId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { user } = useSession();
  const now = useNow(1_000);
  const [declined, setDeclined] = useState<string | null>(null);

  const order = useQuery({ queryKey: ['order', orderId], queryFn: () => ordersApi.get(orderId) });

  // The payment is created when the payment service handles order.created, a moment
  // after the order exists. Until then the API answers 404, so keep asking with growing pauses.
  const payment = useQuery({
    queryKey: ['payment', orderId],
    queryFn: () => paymentsApi.forOrder(orderId),
    retry: (failureCount, error) => (isNotFound(error) ? failureCount < 20 : failureCount < 2),
    retryDelay: (attempt) => Math.min(600 * 1.6 ** attempt, 5_000),
    enabled: order.data?.status === 'pending_payment',
  });

  const goToTracking = () => router.replace(`/orders/${orderId}`);

  const confirm = useMutation({
    mutationFn: (outcome?: 'success' | 'decline') =>
      paymentsApi.confirm(orderId, outcome ? { outcome } : {}),
    onSuccess: () => {
      toast.success('Payment received. The kitchen has your order.');
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      goToTracking();
    },
    onError: (error) => {
      if (isApiError(error) && error.code === 'card_declined') {
        setDeclined(error.message || 'Your card was declined.');
      } else {
        toast.error(isApiError(error) ? error.message : 'The payment did not go through.');
      }
    },
  });

  useLiveTopic(`order:${orderId}`, (event) => {
    if (
      event.type === 'order.paid' ||
      event.type === 'order.status_changed' ||
      event.type === 'order.cancelled'
    ) {
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
    }
  });

  // Paid already (for example in another tab): go straight to tracking.
  const status = order.data?.status;
  useEffect(() => {
    if (status && status !== 'pending_payment' && status !== 'cancelled')
      router.replace(`/orders/${orderId}`);
  }, [status, orderId, router]);

  // Coming back from a Stripe 3-D Secure page: record the payment once.
  const returnedFromStripe = searchParams.get('redirect_status') === 'succeeded';
  const confirmedReturn = useRef(false);
  const { mutate } = confirm;
  useEffect(() => {
    if (returnedFromStripe && payment.data?.provider === 'stripe' && !confirmedReturn.current) {
      confirmedReturn.current = true;
      mutate(undefined);
    }
  }, [returnedFromStripe, payment.data?.provider, mutate]);

  if (order.isPending) return <PaymentSkeleton />;
  if (order.isError) {
    return (
      <Page width="wide">
        <ErrorState
          title={
            isNotFound(order.error) ? 'We could not find this order' : 'Your order did not load'
          }
          error={order.error}
          onRetry={isNotFound(order.error) ? undefined : () => void order.refetch()}
          retrying={order.isFetching}
        />
      </Page>
    );
  }

  const data = order.data;
  const amountLabel = formatMoney(data.total, data.currency);

  if (data.status === 'cancelled') {
    return (
      <Page width="wide">
        <EmptyState
          title="This order is no longer waiting for payment"
          description={
            data.cancellationReason
              ? CANCELLATION_TEXT[data.cancellationReason]
              : 'It was cancelled.'
          }
          action={
            <Button asChild>
              <Link href="/">Browse restaurants</Link>
            </Button>
          }
        />
      </Page>
    );
  }

  const msLeft = data.paymentDueAt ? new Date(data.paymentDueAt).getTime() - now : null;
  const expired = msLeft !== null && msLeft <= 0;

  return (
    <Page width="wide">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-labelledby="pay-heading">
          <PageHeader
            id="pay-heading"
            eyebrow={`Order ${shortId(data.id)}`}
            title="Pay for your order"
          />
          {msLeft !== null ? (
            <p className="mt-3 text-sm text-ink-muted" aria-live="off">
              {expired ? (
                <span className="text-danger">The payment window has closed.</span>
              ) : (
                <>
                  Complete payment within{' '}
                  <span
                    className={
                      msLeft < 120_000
                        ? 'font-semibold text-danger tabular-nums'
                        : 'font-semibold text-ink tabular-nums'
                    }
                  >
                    {formatCountdown(msLeft)}
                  </span>{' '}
                  so the restaurant can start cooking.
                </>
              )}
            </p>
          ) : null}

          <div className="mt-8 rounded-card border border-hairline bg-surface p-5 sm:p-6">
            {payment.isPending ||
            (payment.isError && isNotFound(payment.error) && payment.isFetching) ? (
              <LoadingRegion label="Preparing your payment" className="space-y-4">
                <p className="text-sm text-ink-muted">Preparing your payment…</p>
                <Skeleton className="aspect-[1.586] w-full max-w-sm rounded-card" />
                <Skeleton className="h-12 w-full max-w-sm" />
              </LoadingRegion>
            ) : payment.isError ? (
              <ErrorState
                compact
                title="The payment could not be prepared"
                error={payment.error}
                onRetry={() => void payment.refetch()}
                retrying={payment.isFetching}
              />
            ) : payment.data.status === 'succeeded' ? (
              <div className="space-y-4">
                <p className="text-sm">This order is already paid.</p>
                <Button onClick={goToTracking}>Track your order</Button>
              </div>
            ) : expired ? (
              <EmptyState
                className="border-none py-6"
                title="Too late for this one"
                description="Unpaid orders are released after 15 minutes. Your bag is empty now, but the restaurant is still there."
                action={
                  <Button asChild>
                    <Link href="/">Start a new order</Link>
                  </Button>
                }
              />
            ) : payment.data.provider === 'stripe' &&
              payment.data.clientSecret &&
              payment.data.publishableKey ? (
              <StripePayment
                publishableKey={payment.data.publishableKey}
                clientSecret={payment.data.clientSecret}
                amountLabel={amountLabel}
                returnUrl={`${window.location.origin}/orders/${orderId}/pay`}
                onPaid={async () => {
                  await confirm.mutateAsync(undefined);
                }}
              />
            ) : (
              <>
                <FakeCardPanel
                  amountLabel={amountLabel}
                  holder={user?.name ?? 'Dashly customer'}
                  paying={confirm.isPending && confirm.variables === 'success'}
                  declining={confirm.isPending && confirm.variables === 'decline'}
                  onPay={() => {
                    setDeclined(null);
                    confirm.mutate('success');
                  }}
                  onDecline={() => {
                    setDeclined(null);
                    confirm.mutate('decline');
                  }}
                />
                {declined ? (
                  <Alert className="mt-4 max-w-sm">
                    {declined} Nothing was charged. Try again with the test card.
                  </Alert>
                ) : null}
              </>
            )}
          </div>
          <p className="mt-4 flex items-center gap-2 text-xs text-ink-muted">
            <Lock className="size-3.5 stroke-[1.5]" aria-hidden="true" />
            Card details go straight to the payment provider; Dashly never sees them.
          </p>
        </section>

        <aside aria-label="Order summary" className="lg:pt-16">
          <div className="rounded-card border border-hairline bg-surface p-5">
            <p className="eyebrow">From</p>
            <p className="mt-1 text-lg font-semibold">{data.restaurantName}</p>
            <OrderLines lines={orderLines(data.items)} currency={data.currency} className="mt-4" />
            <div className="pt-4">
              <OrderTotals totals={data} />
            </div>
            <p className="mt-4 border-t border-hairline pt-4 text-sm text-ink-muted">
              To <span className="text-ink">{data.deliveryAddress.line}</span>
            </p>
          </div>
        </aside>
      </div>
    </Page>
  );
}

export function PaymentSkeleton() {
  return (
    <LoadingRegion label="Loading payment">
      <Page width="wide">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div>
            <Skeleton className="h-4 w-24" />
            <Skeleton className="mt-3 h-10 w-72" />
            <Skeleton className="mt-3 h-4 w-80" />
            <Skeleton className="mt-8 h-80 w-full rounded-card" />
          </div>
          <Skeleton className="h-96 rounded-card lg:mt-16" />
        </div>
      </Page>
    </LoadingRegion>
  );
}
