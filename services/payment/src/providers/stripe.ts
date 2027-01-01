import Stripe from 'stripe';
import type { RefundStatus } from '../domain/payment-rules.js';
import type {
  CreateIntentInput,
  IntentStatus,
  PaymentProvider,
  ProviderIntent,
  ProviderRefund,
  RefundInput,
} from './types.js';

/** Payments through Stripe. Only test-mode keys are accepted (see config.ts). */
export class StripeProvider implements PaymentProvider {
  readonly name = 'stripe' as const;
  private readonly stripe: Stripe;

  constructor(secretKey: string) {
    this.stripe = new Stripe(secretKey, {
      // Stripe retries safely because every write below carries an idempotency key.
      maxNetworkRetries: 2,
      timeout: 10_000,
      appInfo: { name: 'dashly-payment' },
    });
  }

  async createIntent(input: CreateIntentInput): Promise<ProviderIntent> {
    const intent = await this.stripe.paymentIntents.create(
      {
        amount: input.amount,
        // Stripe expects lower-case ISO codes. EUR is a normal two-decimal currency
        // at Stripe, so the amount in cents is passed through unchanged.
        currency: input.currency.toLowerCase(),
        // Dashly takes cards only. Automatic methods would add whatever the Stripe
        // account has turned on, such as Bancontact or MB WAY, which Kosovo has no use for.
        allowed_payment_method_types: ['card'],
        description: `Dashly order ${input.orderId}`,
        metadata: { orderId: input.orderId, customerId: input.customerId },
      },
      // The same order always gets the same intent, even if the message is handled twice.
      { idempotencyKey: `intent-${input.orderId}` },
    );
    return toIntent(intent);
  }

  async retrieve(intentId: string): Promise<ProviderIntent> {
    return toIntent(await this.stripe.paymentIntents.retrieve(intentId));
  }

  async cancel(intentId: string): Promise<IntentStatus> {
    try {
      const intent = await this.stripe.paymentIntents.cancel(intentId);
      return intentStatus(intent.status);
    } catch (error) {
      // Stripe refuses to cancel an intent that is already cancelled or paid. Read
      // the real state: a paid intent must be reported so the money goes back.
      const current = await this.retrieve(intentId);
      if (current.status === 'canceled' || current.status === 'succeeded') return current.status;
      throw error;
    }
  }

  async refund(input: RefundInput): Promise<ProviderRefund> {
    const refund = await this.stripe.refunds.create(
      {
        payment_intent: input.intentId,
        amount: input.amount,
        metadata: { orderId: input.orderId },
      },
      // One refund per order, however many times the refund is requested.
      { idempotencyKey: `refund-${input.orderId}` },
    );
    return { id: refund.id, status: refundStatus(refund.status) };
  }
}

function toIntent(intent: Stripe.PaymentIntent): ProviderIntent {
  if (!intent.client_secret) throw new Error(`payment intent ${intent.id} has no client secret`);
  return { id: intent.id, clientSecret: intent.client_secret, status: intentStatus(intent.status) };
}

/** Maps Stripe's detailed intent statuses onto the four Dashly needs. */
export function intentStatus(status: Stripe.PaymentIntent.Status): IntentStatus {
  switch (status) {
    case 'succeeded':
      return 'succeeded';
    case 'canceled':
      return 'canceled';
    // Dashly captures automatically, so an authorised-but-uncaptured intent is still in flight.
    case 'processing':
    case 'requires_capture':
      return 'processing';
    default:
      return 'requires_payment';
  }
}

/** Maps Stripe's refund statuses onto the three Dashly needs. */
export function refundStatus(status: string | null): RefundStatus {
  switch (status) {
    case 'succeeded':
      return 'succeeded';
    case 'failed':
    case 'canceled':
      return 'failed';
    default:
      // `pending` and `requires_action` both mean the money is not back yet.
      return 'pending';
  }
}
