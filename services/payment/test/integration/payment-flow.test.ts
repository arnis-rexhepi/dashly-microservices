import { randomUUID } from 'node:crypto';
import { getValidator } from '@dashly/contracts';
import { DuplicateMessageError, OutboxWriter, type AuthUser } from '@dashly/node-kit';
import { eq } from 'drizzle-orm';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, runMigrations, type Db } from '../../src/db/client.js';
import { outbox, payments, processedMessages, refunds } from '../../src/db/schema.js';
import { PaymentNotFoundYetError } from '../../src/payments/errors.js';
import { PaymentRepository } from '../../src/payments/repository.js';
import { PaymentService } from '../../src/payments/service.js';
import { FakeProvider } from '../../src/providers/fake.js';
import type { ProviderRefund, RefundInput } from '../../src/providers/types.js';
import { CUSTOMER_ID, messageFor, silentLogger } from '../support/fixtures.js';

// Needs a Postgres superuser connection, for example
// TEST_DATABASE_URL=postgres://postgres:dashly-dev-root@localhost:5435/postgres
const adminUrl = process.env.TEST_DATABASE_URL;
/** A fake provider whose refunds take a while, like many real card refunds. */
class SlowRefundProvider extends FakeProvider {
  override refund(input: RefundInput): Promise<ProviderRefund> {
    return Promise.resolve({ id: `fake_re_${input.orderId}`, status: 'pending' });
  }
}

const customer: AuthUser = {
  id: CUSTOMER_ID,
  email: 'arta@dashly.test',
  name: 'Arta',
  role: 'customer',
  expiresAt: new Date(Date.now() + 60 * 60_000),
};

describe.skipIf(!adminUrl)('payment flow against Postgres', () => {
  const dbName = `payment_test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Pool;
  let pool: Pool;
  let db: Db;
  let service: PaymentService;

  beforeAll(async () => {
    // A throwaway database, so the tests never touch the service's real data.
    admin = new Pool({ connectionString: adminUrl, max: 1 });
    await admin.query(`CREATE DATABASE ${dbName}`);
    const url = new URL(adminUrl ?? '');
    url.pathname = `/${dbName}`;
    ({ pool, db } = createDatabase(url.toString(), silentLogger));
    await runMigrations(pool);
    service = new PaymentService({
      db,
      repo: new PaymentRepository(db),
      provider: new FakeProvider(),
      outbox: new OutboxWriter('payment', getValidator()),
      logger: silentLogger,
    });
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
  });

  const outboxFor = async (orderId: string, routingKey: string) =>
    (await db.select().from(outbox).where(eq(outbox.routingKey, routingKey))).filter(
      (row) => (row.payload as { data: { orderId: string } }).data.orderId === orderId,
    );

  const paymentOf = async (orderId: string) =>
    (await db.select().from(payments).where(eq(payments.orderId, orderId)))[0];

  /** Places an order (through the order.created message) and returns its id. */
  async function placeOrder(): Promise<string> {
    const orderId = randomUUID();
    await service.onOrderCreated(messageFor('order.created', { orderId, customerId: CUSTOMER_ID }));
    return orderId;
  }

  it('order.created, then a successful confirm, puts payment.succeeded in the outbox', async () => {
    const orderId = await placeOrder();
    expect(await paymentOf(orderId)).toMatchObject({
      status: 'requires_payment',
      amount: 940,
      provider: 'fake',
    });

    const view = await service.confirm(orderId, customer, 'success');
    expect(view.status).toBe('succeeded');
    expect(view).not.toHaveProperty('clientSecret');

    // Confirming again is safe and adds nothing.
    await service.confirm(orderId, customer, 'success');
    const events = await outboxFor(orderId, 'payment.succeeded.v1');
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      type: 'payment.succeeded',
      source: 'payment',
      correlationId: orderId,
      data: {
        orderId,
        customerId: CUSTOMER_ID,
        amount: 940,
        currency: 'EUR',
        provider: 'fake',
      },
    });
  });

  it('a declined card leaves the payment open', async () => {
    const orderId = await placeOrder();
    await expect(service.confirm(orderId, customer, 'decline')).rejects.toMatchObject({
      statusCode: 402,
      code: 'card_declined',
    });
    expect((await paymentOf(orderId))?.status).toBe('requires_payment');
    expect(await outboxFor(orderId, 'payment.succeeded.v1')).toHaveLength(0);
  });

  it('payment.refund_requested refunds a paid order and emits payment.refunded', async () => {
    const orderId = await placeOrder();
    await service.confirm(orderId, customer, 'success');
    await service.onRefundRequested(
      messageFor('payment.refund_requested', { orderId, reason: 'restaurant_rejected' }),
    );

    const payment = await paymentOf(orderId);
    expect(payment).toMatchObject({ status: 'refunded', refundedAmount: 940 });
    const [refund] = await db
      .select()
      .from(refunds)
      .where(eq(refunds.paymentId, payment?.id ?? ''));
    expect(refund).toMatchObject({
      amount: 940,
      reason: 'restaurant_rejected',
      status: 'succeeded',
    });
    const events = await outboxFor(orderId, 'payment.refunded.v1');
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({
      data: { orderId, amount: 940, reason: 'restaurant_rejected' },
    });

    // A second, different refund request for the same order is a no-op.
    await service.onRefundRequested(
      messageFor('payment.refund_requested', { orderId, reason: 'restaurant_rejected' }),
    );
    expect(await outboxFor(orderId, 'payment.refunded.v1')).toHaveLength(1);
  });

  it('handles a duplicate delivery of the same message only once', async () => {
    const orderId = randomUUID();
    const created = messageFor('order.created', { orderId, customerId: CUSTOMER_ID });
    await service.onOrderCreated(created);
    await expect(service.onOrderCreated(created)).rejects.toBeInstanceOf(DuplicateMessageError);
    expect(await db.select().from(payments).where(eq(payments.orderId, orderId))).toHaveLength(1);

    await service.confirm(orderId, customer, 'success');
    const refund = messageFor('payment.refund_requested', { orderId, reason: 'no_courier_found' });
    await service.onRefundRequested(refund);
    await expect(service.onRefundRequested(refund)).rejects.toBeInstanceOf(DuplicateMessageError);
    expect(await outboxFor(orderId, 'payment.refunded.v1')).toHaveLength(1);
  });

  it('order.cancelled cancels an unpaid payment so it can no longer be paid', async () => {
    const orderId = await placeOrder();
    await service.onOrderCancelled(
      messageFor('order.cancelled', { orderId, reason: 'payment_timeout', refundRequired: false }),
    );
    expect(await paymentOf(orderId)).toMatchObject({
      status: 'canceled',
      cancellationReason: 'payment_timeout',
    });
    await expect(service.confirm(orderId, customer, 'success')).rejects.toMatchObject({
      statusCode: 409,
      code: 'payment_canceled',
    });
    expect(await outboxFor(orderId, 'payment.succeeded.v1')).toHaveLength(0);
  });

  it('a refund request for an unpaid order cancels it without a refund event', async () => {
    const orderId = await placeOrder();
    await service.onRefundRequested(
      messageFor('payment.refund_requested', { orderId, reason: 'customer_cancelled' }),
    );
    expect((await paymentOf(orderId))?.status).toBe('canceled');
    expect(await outboxFor(orderId, 'payment.refunded.v1')).toHaveLength(0);
  });

  it('a refund request that arrives before order.created is retried, not lost', async () => {
    const orderId = randomUUID();
    const refund = messageFor('payment.refund_requested', {
      orderId,
      reason: 'restaurant_timeout',
    });
    await expect(service.onRefundRequested(refund)).rejects.toBeInstanceOf(PaymentNotFoundYetError);
    // The inbox entry was rolled back with the failure, so the retry is processed normally.
    const inbox = await db
      .select()
      .from(processedMessages)
      .where(eq(processedMessages.messageId, refund.envelope.id));
    expect(inbox).toHaveLength(0);
  });

  it('a Stripe payment_intent.succeeded webhook records the payment once', async () => {
    const orderId = await placeOrder();
    const intentId = `fake_pi_${orderId}`;
    await service.onWebhook({ kind: 'intent_succeeded', eventId: 'evt_a', intentId });
    await service.onWebhook({ kind: 'intent_succeeded', eventId: 'evt_a', intentId });
    expect((await paymentOf(orderId))?.status).toBe('succeeded');
    expect(await outboxFor(orderId, 'payment.succeeded.v1')).toHaveLength(1);
  });

  it('money that arrives after the cancellation is refunded straight away', async () => {
    const orderId = await placeOrder();
    await service.onOrderCancelled(
      messageFor('order.cancelled', {
        orderId,
        reason: 'customer_cancelled',
        refundRequired: false,
      }),
    );
    await service.onWebhook({
      kind: 'intent_succeeded',
      eventId: 'evt_late',
      intentId: `fake_pi_${orderId}`,
    });

    expect((await paymentOf(orderId))?.status).toBe('refunded');
    expect(await outboxFor(orderId, 'payment.succeeded.v1')).toHaveLength(0);
    const events = await outboxFor(orderId, 'payment.refunded.v1');
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ data: { reason: 'customer_cancelled' } });
  });

  it('a pending refund completes when the provider reports it', async () => {
    const slow = new PaymentService({
      db,
      repo: new PaymentRepository(db),
      provider: new SlowRefundProvider(),
      outbox: new OutboxWriter('payment', getValidator()),
      logger: silentLogger,
    });
    const orderId = randomUUID();
    await slow.onOrderCreated(messageFor('order.created', { orderId, customerId: CUSTOMER_ID }));
    await slow.confirm(orderId, customer, 'success');
    await slow.onRefundRequested(
      messageFor('payment.refund_requested', { orderId, reason: 'restaurant_rejected' }),
    );
    expect(await paymentOf(orderId)).toMatchObject({ status: 'refund_pending', refundedAmount: 0 });
    expect(await outboxFor(orderId, 'payment.refunded.v1')).toHaveLength(0);

    const update = {
      kind: 'refund_updated',
      eventId: 'evt_r',
      refundId: `fake_re_${orderId}`,
      status: 'succeeded',
      orderId,
    } as const;
    await slow.onWebhook(update);
    await slow.onWebhook(update);
    expect(await paymentOf(orderId)).toMatchObject({ status: 'refunded', refundedAmount: 940 });
    expect(await outboxFor(orderId, 'payment.refunded.v1')).toHaveLength(1);
  });
});
