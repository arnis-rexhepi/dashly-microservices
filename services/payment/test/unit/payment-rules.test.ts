import { describe, expect, it } from 'vitest';
import {
  PAYMENT_STATUSES,
  assertTransition,
  canTransition,
  decideOnOrderCancelled,
  decideOnProviderSuccess,
  decideOnRefundRequested,
  lateRefundReason,
  refundableAmount,
  statusAfterRefund,
  InvalidTransitionError,
  type PaymentStatus,
} from '../../src/domain/payment-rules.js';

describe('payment status transitions', () => {
  const allowed: [PaymentStatus, PaymentStatus][] = [
    ['requires_payment', 'succeeded'],
    ['requires_payment', 'canceled'],
    ['succeeded', 'refund_pending'],
    ['succeeded', 'refunded'],
    ['refund_pending', 'refunded'],
    ['canceled', 'refunded'],
    ['canceled', 'refund_pending'],
  ];

  it.each(allowed)('allows %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(() => assertTransition(from, to)).not.toThrow();
  });

  it('rejects every other move', () => {
    const isAllowed = (from: PaymentStatus, to: PaymentStatus) =>
      allowed.some(([f, t]) => f === from && t === to);
    for (const from of PAYMENT_STATUSES) {
      for (const to of PAYMENT_STATUSES) {
        if (isAllowed(from, to)) continue;
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(false);
        expect(() => assertTransition(from, to)).toThrow(InvalidTransitionError);
      }
    }
  });

  it('treats refunded as final', () => {
    for (const to of PAYMENT_STATUSES) expect(canTransition('refunded', to)).toBe(false);
  });

  it('never lets a cancelled payment become succeeded', () => {
    expect(canTransition('canceled', 'succeeded')).toBe(false);
  });
});

describe('when the provider reports a successful payment', () => {
  it('marks an open payment as succeeded', () => {
    expect(decideOnProviderSuccess('requires_payment')).toBe('mark_succeeded');
  });

  it('refunds a payment that arrived after the order was cancelled', () => {
    expect(decideOnProviderSuccess('canceled')).toBe('refund_late_payment');
  });

  it.each(['succeeded', 'refund_pending', 'refunded'] as const)(
    'does nothing when already %s',
    (status) => {
      expect(decideOnProviderSuccess(status)).toBe('already_recorded');
    },
  );
});

describe('when the order is cancelled', () => {
  it('cancels an unpaid payment', () => {
    expect(decideOnOrderCancelled('requires_payment')).toBe('cancel_intent');
  });

  it.each(['succeeded', 'refund_pending', 'refunded', 'canceled'] as const)(
    'leaves a %s payment alone',
    (status) => {
      // Refunds only start from the separate payment.refund_requested command.
      expect(decideOnOrderCancelled(status)).toBe('nothing');
    },
  );
});

describe('refund requests', () => {
  it('refunds a paid payment', () => {
    expect(decideOnRefundRequested('succeeded')).toBe('refund');
  });

  it('cancels an unpaid payment instead of refunding', () => {
    expect(decideOnRefundRequested('requires_payment')).toBe('cancel_intent');
  });

  it.each(['refund_pending', 'refunded', 'canceled'] as const)('is a no-op when %s', (status) => {
    expect(decideOnRefundRequested(status)).toBe('nothing');
  });

  it('refunds everything not yet returned', () => {
    expect(refundableAmount({ status: 'succeeded', amount: 940, refundedAmount: 0 })).toBe(940);
    expect(refundableAmount({ status: 'succeeded', amount: 940, refundedAmount: 140 })).toBe(800);
    expect(refundableAmount({ status: 'refunded', amount: 940, refundedAmount: 940 })).toBe(0);
  });

  it('never returns a negative amount', () => {
    expect(refundableAmount({ status: 'refunded', amount: 100, refundedAmount: 150 })).toBe(0);
  });

  it('maps the provider refund status to the payment status', () => {
    expect(statusAfterRefund('succeeded')).toBe('refunded');
    expect(statusAfterRefund('pending')).toBe('refund_pending');
  });

  it('uses the cancellation reason for a late payment, with a sensible default', () => {
    expect(lateRefundReason('customer_cancelled')).toBe('customer_cancelled');
    expect(lateRefundReason(null)).toBe('payment_timeout');
  });
});
