import { Counter, registry } from '@dashly/node-kit';

/** Payments reaching a status, by provider. `declined` counts fake-card declines. */
export const paymentsTotal = new Counter({
  name: 'dashly_payments_total',
  help: 'Payments that reached a status, by provider and status.',
  labelNames: ['provider', 'status'] as const,
  registers: [registry],
});

/** Refunds that completed, by why the order was cancelled. */
export const refundsTotal = new Counter({
  name: 'dashly_refunds_total',
  help: 'Refunds completed, by cancellation reason.',
  labelNames: ['reason'] as const,
  registers: [registry],
});

/** Money collected, in minor units, by currency. */
export const paymentAmountTotal = new Counter({
  name: 'dashly_payment_amount_minor_total',
  help: 'Amount of successful payments in minor units (cents for EUR), by currency.',
  labelNames: ['currency'] as const,
  registers: [registry],
});
