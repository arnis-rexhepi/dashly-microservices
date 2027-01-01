import { PermanentError } from '@dashly/node-kit';

/**
 * The payment row for an order does not exist yet, usually because `order.created`
 * is still waiting in the queue. Retrying a little later fixes it.
 */
export class PaymentNotFoundYetError extends Error {
  constructor(orderId: string) {
    super(`no payment for order ${orderId} yet`);
    this.name = 'PaymentNotFoundYetError';
  }
}

/** The payment was made with a provider this process is not running (for example Stripe keys were removed). */
export class ProviderMismatchError extends PermanentError {
  constructor(expected: string, actual: string) {
    super(`payment belongs to the ${expected} provider but this service runs ${actual}`);
    this.name = 'ProviderMismatchError';
  }
}

/** The provider refused a refund outright; someone has to look at it. */
export class RefundRejectedError extends PermanentError {
  constructor(orderId: string) {
    super(`the provider rejected the refund for order ${orderId}`);
    this.name = 'RefundRejectedError';
  }
}

/** A Stripe webhook arrived before our own write about the same object was committed. */
export class WebhookTooEarlyError extends Error {
  constructor(what: string) {
    super(`${what} is not recorded yet`);
    this.name = 'WebhookTooEarlyError';
  }
}

/**
 * The payment's status changed between reading it and locking it, so the provider
 * results prepared for the old status may not fit. The change is worked out again.
 */
export class PaymentChangedError extends Error {
  constructor(orderId: string) {
    super(`payment of order ${orderId} changed while the provider answered`);
    this.name = 'PaymentChangedError';
  }
}
