import type { z } from 'zod';
import type { Payment } from '../db/schema.js';
import type { adminPaymentSchema, paymentViewSchema } from '../http/schemas.js';

/** What a customer's browser sees: enough to show and complete the payment. */
export type PaymentView = z.infer<typeof paymentViewSchema>;

/** One row of the admin payments table. */
export type AdminPaymentView = z.infer<typeof adminPaymentSchema>;

/** Builds the customer view. The client secret is only shared while there is something to pay. */
export function toPaymentView(payment: Payment, publishableKey?: string): PaymentView {
  const payable = payment.status === 'requires_payment';
  return {
    id: payment.id,
    orderId: payment.orderId,
    status: payment.status,
    amount: payment.amount,
    currency: payment.currency,
    provider: payment.provider,
    ...(payable ? { clientSecret: payment.clientSecret } : {}),
    ...(payment.provider === 'stripe' && publishableKey ? { publishableKey } : {}),
  };
}

/** Builds one row of the admin payments table, with dates as ISO strings. */
export function toAdminPaymentView(payment: Payment): AdminPaymentView {
  return {
    id: payment.id,
    orderId: payment.orderId,
    customerId: payment.customerId,
    status: payment.status,
    amount: payment.amount,
    refundedAmount: payment.refundedAmount,
    currency: payment.currency,
    provider: payment.provider,
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
  };
}
