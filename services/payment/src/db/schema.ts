import type { CancellationReason } from '@dashly/contracts';
import { sql } from 'drizzle-orm';
import { check, index, integer, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { PAYMENT_STATUSES, type ProviderName, type RefundStatus } from '../domain/payment-rules.js';

// The shared outbox and inbox tables, so migrations create them next to ours.
export { outbox, processedMessages } from '@dashly/node-kit';

export const paymentStatus = pgEnum('payment_status', PAYMENT_STATUSES);
export const refundStatus = pgEnum('refund_status', ['pending', 'succeeded', 'failed']);

/** One payment per order. Amounts are integers in minor units (cents for EUR). */
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Unique, so a repeated `order.created` can never create a second payment.
    orderId: uuid('order_id').notNull().unique(),
    customerId: uuid('customer_id').notNull(),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull(),
    provider: text('provider').$type<ProviderName>().notNull(),
    providerPaymentId: text('provider_payment_id').notNull().unique(),
    clientSecret: text('client_secret').notNull(),
    status: paymentStatus('status').notNull().default('requires_payment'),
    refundedAmount: integer('refunded_amount').notNull().default(0),
    // Kept so a payment that lands after the cancellation is refunded with the right reason.
    cancellationReason: text('cancellation_reason').$type<CancellationReason>(),
    succeededAt: timestamp('succeeded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('payments_created_at_idx').on(t.createdAt),
    index('payments_status_idx').on(t.status),
    // The database itself refuses a refund larger than the payment.
    check(
      'payments_amounts_valid',
      sql`${t.amount} >= 0 AND ${t.refundedAmount} BETWEEN 0 AND ${t.amount}`,
    ),
  ],
);

/** Money returned to a customer. */
export const refunds = pgTable(
  'refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Unique: Dashly refunds a payment in full, once.
    paymentId: uuid('payment_id')
      .notNull()
      .unique()
      .references(() => payments.id),
    amount: integer('amount').notNull(),
    reason: text('reason').$type<CancellationReason>().notNull(),
    providerRefundId: text('provider_refund_id').notNull().unique(),
    status: refundStatus('status').$type<RefundStatus>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('refunds_amount_positive', sql`${t.amount} > 0`)],
);

export type Payment = typeof payments.$inferSelect;
export type NewPayment = typeof payments.$inferInsert;
export type Refund = typeof refunds.$inferSelect;
