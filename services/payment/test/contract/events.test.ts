import { getValidator, type CancellationReason } from '@dashly/contracts';
import { OutboxWriter, type Inserter } from '@dashly/node-kit';
import { describe, expect, it } from 'vitest';
import { CONSUMED_EVENTS } from '../../src/messaging/consumer.js';
import { paymentRefundedData, paymentSucceededData } from '../../src/payments/events.js';
import { loadExample, makePayment } from '../support/fixtures.js';

const validator = getValidator();

/** Captures what the outbox writer would insert, so the stored envelope can be checked. */
function capture(): { inserter: Inserter; rows: { routingKey: string; payload: unknown }[] } {
  const rows: { routingKey: string; payload: unknown }[] = [];
  const inserter: Inserter = {
    insert: () => ({
      values: (row) => {
        rows.push({ routingKey: row.routingKey, payload: row.payload });
        return Promise.resolve();
      },
    }),
  };
  return { inserter, rows };
}

describe('events the payment service publishes', () => {
  const writer = new OutboxWriter('payment', validator);

  it.each(['fake', 'stripe'] as const)(
    'payment.succeeded from the %s provider matches its schema',
    async (provider) => {
      const { inserter, rows } = capture();
      const payment = makePayment({ status: 'succeeded', provider });
      await writer.enqueue(inserter, 'payment.succeeded', paymentSucceededData(payment), {
        correlationId: payment.orderId,
      });
      expect(rows[0]?.routingKey).toBe('payment.succeeded.v1');
      expect(validator.validate(rows[0]?.payload)).toMatchObject({ ok: true });
    },
  );

  const reasons: CancellationReason[] = [
    'payment_timeout',
    'customer_cancelled',
    'restaurant_rejected',
    'restaurant_timeout',
    'no_courier_found',
  ];

  it.each(reasons)('payment.refunded for %s matches its schema', async (reason) => {
    const { inserter, rows } = capture();
    const payment = makePayment({ status: 'refunded', refundedAmount: 940 });
    await writer.enqueue(inserter, 'payment.refunded', paymentRefundedData(payment, 940, reason), {
      correlationId: payment.orderId,
    });
    expect(rows[0]?.routingKey).toBe('payment.refunded.v1');
    expect(validator.validate(rows[0]?.payload)).toMatchObject({ ok: true });
  });

  it('a broken event is refused before it reaches the outbox', async () => {
    const { inserter, rows } = capture();
    const data = { ...paymentSucceededData(makePayment()), currency: 'euro' };
    await expect(writer.enqueue(inserter, 'payment.succeeded', data)).rejects.toThrow(
      /breaks its contract/,
    );
    expect(rows).toHaveLength(0);
  });
});

describe('events the payment service consumes', () => {
  it.each(CONSUMED_EVENTS)('the %s example parses and validates', (type) => {
    const result = validator.validate(loadExample(type));
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('order.created carries everything needed to create the payment', () => {
    const { data } = loadExample('order.created');
    expect(data).toMatchObject({
      orderId: expect.any(String),
      customerId: expect.any(String),
      total: expect.any(Number),
      currency: expect.stringMatching(/^[A-Z]{3}$/),
    });
    expect(Number.isInteger(data.total)).toBe(true);
  });

  it('order.cancelled and payment.refund_requested carry the order and the reason', () => {
    expect(loadExample('order.cancelled').data).toMatchObject({
      orderId: expect.any(String),
      reason: expect.any(String),
    });
    expect(loadExample('payment.refund_requested').data).toMatchObject({
      orderId: expect.any(String),
      reason: expect.any(String),
    });
  });
});
