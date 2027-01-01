import type { CancellationReason } from '@dashly/contracts';

/** Every state a payment can be in. */
export const PAYMENT_STATUSES = [
  'requires_payment',
  'succeeded',
  'refund_pending',
  'refunded',
  'canceled',
] as const;

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** The payment providers Dashly can use. */
export const PROVIDER_NAMES = ['stripe', 'fake'] as const;

/** Which payment provider handles the money. */
export type ProviderName = (typeof PROVIDER_NAMES)[number];

/** The fields the business rules look at. */
export interface PaymentState {
  status: PaymentStatus;
  amount: number;
  refundedAmount: number;
}

/**
 * Allowed moves between statuses. Anything else is a bug or a stale message.
 * `canceled` can still move to a refund: if the customer's bank took the money at the
 * same moment the order was cancelled, we give it back instead of keeping it.
 * A refund that fails at the provider leaves the payment in `refund_pending` and is
 * logged for a person to follow up, because retrying a failed refund automatically
 * could return the money twice.
 */
const TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  requires_payment: ['succeeded', 'canceled'],
  succeeded: ['refund_pending', 'refunded'],
  refund_pending: ['refunded'],
  refunded: [],
  canceled: ['refund_pending', 'refunded'],
};

/** Thrown when code tries a status change the rules do not allow. */
export class InvalidTransitionError extends Error {
  constructor(
    readonly from: PaymentStatus,
    readonly to: PaymentStatus,
  ) {
    super(`a payment cannot move from ${from} to ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

/** Returns true when a payment may move from one status to the other. */
export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Throws InvalidTransitionError unless the move is allowed. */
export function assertTransition(from: PaymentStatus, to: PaymentStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

/** What to do when the provider says the customer's money was taken. */
export type SuccessDecision =
  /** Normal case: record the payment and tell the order service. */
  | 'mark_succeeded'
  /** The order was cancelled first, so the money must go straight back. */
  | 'refund_late_payment'
  /** Already recorded (a second confirm call or a repeated webhook). */
  | 'already_recorded';

export function decideOnProviderSuccess(status: PaymentStatus): SuccessDecision {
  switch (status) {
    case 'requires_payment':
      return 'mark_succeeded';
    case 'canceled':
      return 'refund_late_payment';
    case 'succeeded':
    case 'refund_pending':
    case 'refunded':
      return 'already_recorded';
  }
}

/** What to do when the order is cancelled. Refunds are never started here: the order service asks for them separately. */
export type CancelDecision = 'cancel_intent' | 'nothing';

export function decideOnOrderCancelled(status: PaymentStatus): CancelDecision {
  // Only an unpaid payment is cancelled, so a payment that arrives late cannot succeed.
  return status === 'requires_payment' ? 'cancel_intent' : 'nothing';
}

/** What to do with a `payment.refund_requested` command. */
export type RefundDecision =
  /** Money was taken: give all of it back. */
  | 'refund'
  /** Nothing was paid yet: cancel the intent so nothing can be paid later. */
  | 'cancel_intent'
  /** Already refunded, refund on its way, or nothing to refund. */
  | 'nothing';

export function decideOnRefundRequested(status: PaymentStatus): RefundDecision {
  switch (status) {
    case 'succeeded':
      return 'refund';
    case 'requires_payment':
      return 'cancel_intent';
    case 'refund_pending':
    case 'refunded':
    case 'canceled':
      return 'nothing';
  }
}

/** The amount still refundable. Dashly only refunds in full, so this is everything not yet returned. */
export function refundableAmount(payment: PaymentState): number {
  return Math.max(0, payment.amount - payment.refundedAmount);
}

/** Status of a refund at the provider, reduced to what Dashly cares about. */
export type RefundStatus = 'pending' | 'succeeded' | 'failed';

/** The payment status once a refund was accepted by the provider (failed refunds never get here). */
export function statusAfterRefund(refund: Exclude<RefundStatus, 'failed'>): PaymentStatus {
  return refund === 'succeeded' ? 'refunded' : 'refund_pending';
}

/** Reason stored for a payment refunded because it arrived after the order was cancelled. */
export function lateRefundReason(
  cancellationReason: CancellationReason | null,
): CancellationReason {
  // The order service only cancels unpaid orders on a timeout or at the customer's request.
  return cancellationReason ?? 'payment_timeout';
}
