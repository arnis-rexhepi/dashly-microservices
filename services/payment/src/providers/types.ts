import type { ProviderName, RefundStatus } from '../domain/payment-rules.js';

/** Status of a payment intent at the provider, reduced to what Dashly cares about. */
export type IntentStatus = 'requires_payment' | 'processing' | 'succeeded' | 'canceled';

/** A payment intent: the provider's record of money we want to collect. */
export interface ProviderIntent {
  id: string;
  /** Handed to the browser so it can collect the card details directly with the provider. */
  clientSecret: string;
  status: IntentStatus;
}

export interface CreateIntentInput {
  orderId: string;
  customerId: string;
  /** Minor units, for example cents for EUR. */
  amount: number;
  currency: string;
}

export interface RefundInput {
  intentId: string;
  orderId: string;
  amount: number;
}

export interface ProviderRefund {
  id: string;
  status: RefundStatus;
}

/**
 * The calls Dashly makes to a payment provider. Every call is safe to repeat:
 * a retried message or request must never charge or refund twice.
 */
export interface PaymentProvider {
  readonly name: ProviderName;
  /** Creates the intent for an order, or returns the one already created for it. */
  createIntent(input: CreateIntentInput): Promise<ProviderIntent>;
  /** Reads the current state of an intent from the provider. */
  retrieve(intentId: string): Promise<ProviderIntent>;
  /** Cancels an unpaid intent. Returns the final status, which is `succeeded` if the customer paid first. */
  cancel(intentId: string): Promise<IntentStatus>;
  /** Refunds the given amount of a paid intent, at most once per order. */
  refund(input: RefundInput): Promise<ProviderRefund>;
}
