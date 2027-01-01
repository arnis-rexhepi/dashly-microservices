import type {
  CreateIntentInput,
  IntentStatus,
  PaymentProvider,
  ProviderIntent,
  ProviderRefund,
  RefundInput,
} from './types.js';

/** The two results the fake card form can ask for. */
export type FakeOutcome = 'success' | 'decline';

/** The fake bank declined the card. */
export class CardDeclinedError extends Error {
  constructor() {
    super('the card was declined');
    this.name = 'CardDeclinedError';
  }
}

/** The intent was cancelled, so it can no longer be paid. */
export class IntentCanceledError extends Error {
  constructor(intentId: string) {
    super(`payment intent ${intentId} was cancelled`);
    this.name = 'IntentCanceledError';
  }
}

/**
 * A provider that runs in the process, for local development, demos and tests,
 * so the whole order flow works without a Stripe account. Ids are derived from
 * the order id, which makes every call naturally idempotent, like Stripe's
 * idempotency keys. State lives in memory; the database stays the source of truth.
 */
export class FakeProvider implements PaymentProvider {
  readonly name = 'fake' as const;
  private readonly intents = new Map<string, IntentStatus>();

  createIntent(input: CreateIntentInput): Promise<ProviderIntent> {
    return this.retrieve(`fake_pi_${input.orderId}`);
  }

  retrieve(intentId: string): Promise<ProviderIntent> {
    const orderId = intentId.replace(/^fake_pi_/, '');
    return Promise.resolve({
      id: intentId,
      clientSecret: `fake_secret_${orderId}`,
      status: this.intents.get(intentId) ?? 'requires_payment',
    });
  }

  /** Simulates the customer submitting the card form. A decline changes nothing. */
  pay(intentId: string, outcome: FakeOutcome): Promise<void> {
    const status = this.intents.get(intentId) ?? 'requires_payment';
    if (status === 'canceled') return Promise.reject(new IntentCanceledError(intentId));
    if (status === 'succeeded') return Promise.resolve();
    if (outcome === 'decline') return Promise.reject(new CardDeclinedError());
    this.intents.set(intentId, 'succeeded');
    return Promise.resolve();
  }

  cancel(intentId: string): Promise<IntentStatus> {
    const status = this.intents.get(intentId) ?? 'requires_payment';
    if (status === 'succeeded') return Promise.resolve('succeeded');
    this.intents.set(intentId, 'canceled');
    return Promise.resolve('canceled');
  }

  refund(input: RefundInput): Promise<ProviderRefund> {
    return Promise.resolve({ id: `fake_re_${input.orderId}`, status: 'succeeded' });
  }
}
