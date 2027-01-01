import type { CancellationReason, PaymentRefundedV1, PaymentSucceededV1 } from '@dashly/contracts';
import type { Payment } from '../db/schema.js';

/** Data of the `payment.succeeded` event for a payment. */
export function paymentSucceededData(payment: Payment): PaymentSucceededV1 {
  return {
    paymentId: payment.id,
    orderId: payment.orderId,
    customerId: payment.customerId,
    amount: payment.amount,
    currency: payment.currency,
    provider: payment.provider,
  };
}

/** Data of the `payment.refunded` event for a refund of `amount`. */
export function paymentRefundedData(
  payment: Payment,
  amount: number,
  reason: CancellationReason,
): PaymentRefundedV1 {
  return {
    paymentId: payment.id,
    orderId: payment.orderId,
    customerId: payment.customerId,
    amount,
    currency: payment.currency,
    reason,
  };
}
