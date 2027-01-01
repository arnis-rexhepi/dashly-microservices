'use client';

import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { COLORS } from '@/lib/colors';
import { Alert } from '@/components/ui/alert';

const stripePromises = new Map<string, Promise<Stripe | null>>();

/** Loads Stripe.js once per publishable key. */
function stripeFor(publishableKey: string) {
  let promise = stripePromises.get(publishableKey);
  if (!promise) {
    promise = loadStripe(publishableKey);
    stripePromises.set(publishableKey, promise);
  }
  return promise;
}

/** Stripe's Payment Element, styled to match Dashly. */
export function StripePayment({
  publishableKey,
  clientSecret,
  amountLabel,
  returnUrl,
  onPaid,
}: {
  publishableKey: string;
  clientSecret: string;
  amountLabel: string;
  returnUrl: string;
  onPaid: () => Promise<void>;
}) {
  return (
    <Elements
      stripe={stripeFor(publishableKey)}
      options={{
        clientSecret,
        // The card form lives in Stripe's own frame, so it loads our font itself.
        fonts: [
          {
            cssSrc:
              'https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600&display=swap',
          },
        ],
        appearance: {
          theme: 'flat',
          variables: {
            colorPrimary: COLORS.brandStrong,
            colorBackground: COLORS.white,
            colorText: COLORS.ink,
            colorTextSecondary: COLORS.inkMuted,
            colorDanger: COLORS.danger,
            // Stripe joins the card number, expiry and code fields into one block,
            // so they keep rounded corners (the --radius-input token) rather than pills.
            borderRadius: '12px',
            fontFamily: 'Figtree, system-ui, sans-serif',
          },
          rules: {
            '.Input': { border: `1px solid ${COLORS.hairlineStrong}`, boxShadow: 'none' },
            '.Input:focus': {
              border: `1px solid ${COLORS.ink}`,
              boxShadow: '0 0 0 4px rgba(20,20,20,0.08)',
            },
            '.Tab': { border: `1px solid ${COLORS.hairline}`, boxShadow: 'none' },
          },
        },
      }}
    >
      <StripeForm amountLabel={amountLabel} returnUrl={returnUrl} onPaid={onPaid} />
    </Elements>
  );
}

function StripeForm({
  amountLabel,
  returnUrl,
  onPaid,
}: {
  amountLabel: string;
  returnUrl: string;
  onPaid: () => Promise<void>;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!stripe || !elements) return;
    setSubmitting(true);
    setError(null);
    // Cards that need no extra step finish here; others (3-D Secure) come back to returnUrl.
    const result = await stripe.confirmPayment({
      elements,
      redirect: 'if_required',
      confirmParams: { return_url: returnUrl },
    });
    if (result.error) {
      setError(result.error.message ?? 'The payment did not go through.');
      setSubmitting(false);
      return;
    }
    try {
      await onPaid();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <PaymentElement options={{ layout: 'tabs' }} onChange={() => setError(null)} />
      {error ? <Alert>{error}</Alert> : null}
      <Button type="submit" size="lg" className="w-full" disabled={!stripe} loading={submitting}>
        Pay {amountLabel}
      </Button>
    </form>
  );
}
