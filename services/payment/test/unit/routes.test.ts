import { randomUUID } from 'node:crypto';
import { getValidator } from '@dashly/contracts';
import { OutboxWriter, TokenVerifier } from '@dashly/node-kit';
import type { FastifyInstance } from 'fastify';
import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { Db } from '../../src/db/client.js';
import type { Payment } from '../../src/db/schema.js';
import type { PaymentRepository } from '../../src/payments/repository.js';
import { PaymentService } from '../../src/payments/service.js';
import { FakeProvider } from '../../src/providers/fake.js';
import { StripeWebhookVerifier } from '../../src/providers/stripe-webhooks.js';
import {
  ADMIN_ID,
  CUSTOMER_ID,
  OTHER_CUSTOMER_ID,
  makePayment,
  silentLogger,
} from '../support/fixtures.js';
import { TestIssuer } from '../support/tokens.js';

const WEBHOOK_SECRET = 'whsec_route_test';
const issuer = new TestIssuer();

let payments: Map<string, Payment>;
let transaction: ReturnType<typeof vi.fn>;
let service: PaymentService;
let app: FastifyInstance;

beforeAll(async () => {
  await issuer.start();
});

afterAll(() => {
  issuer.stop();
});

beforeEach(async () => {
  payments = new Map();
  // These tests cover the HTTP layer and the checks done before any write; a
  // transaction here would mean a state change, so it fails loudly.
  transaction = vi.fn(() => Promise.reject(new Error('no database in route tests')));
  const repo = {
    findByOrderId: (orderId: string) => Promise.resolve(payments.get(orderId)),
    list: () => Promise.resolve({ items: [...payments.values()], total: payments.size }),
  } as unknown as PaymentRepository;
  service = new PaymentService({
    db: { transaction } as unknown as Db,
    repo,
    provider: new FakeProvider(),
    outbox: new OutboxWriter('payment', getValidator()),
    logger: silentLogger,
  });
  app = await buildApp({
    logger: silentLogger,
    version: 'test',
    auth: new TokenVerifier(issuer.jwksUrl),
    service,
    webhookVerifier: new StripeWebhookVerifier(WEBHOOK_SECRET),
  });
});

function addPayment(overrides: Partial<Payment> = {}): Payment {
  const payment = makePayment(overrides);
  payments.set(payment.orderId, payment);
  return payment;
}

describe('GET /payments/orders/:orderId', () => {
  it('asks for a token', async () => {
    const payment = addPayment();
    const res = await app.inject({ url: `/payments/orders/${payment.orderId}` });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: { code: 'unauthorized' } });
  });

  it('shows the owner the payment with its client secret', async () => {
    const payment = addPayment();
    const res = await app.inject({
      url: `/payments/orders/${payment.orderId}`,
      headers: issuer.bearer(CUSTOMER_ID, 'customer'),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: payment.id,
      orderId: payment.orderId,
      status: 'requires_payment',
      amount: 940,
      currency: 'EUR',
      provider: 'fake',
      clientSecret: payment.clientSecret,
    });
  });

  it('hides the client secret once paid', async () => {
    const payment = addPayment({ status: 'succeeded' });
    const res = await app.inject({
      url: `/payments/orders/${payment.orderId}`,
      headers: issuer.bearer(CUSTOMER_ID, 'customer'),
    });
    expect(res.json()).not.toHaveProperty('clientSecret');
  });

  it("refuses another customer's payment", async () => {
    const payment = addPayment();
    const res = await app.inject({
      url: `/payments/orders/${payment.orderId}`,
      headers: issuer.bearer(OTHER_CUSTOMER_ID, 'customer'),
    });
    expect(res.statusCode).toBe(403);
  });

  it('refuses restaurant and courier accounts', async () => {
    const payment = addPayment();
    for (const role of ['restaurant', 'courier'] as const) {
      const res = await app.inject({
        url: `/payments/orders/${payment.orderId}`,
        headers: issuer.bearer(CUSTOMER_ID, role),
      });
      expect(res.statusCode).toBe(403);
    }
  });

  it('lets an admin see any payment', async () => {
    const payment = addPayment();
    const res = await app.inject({
      url: `/payments/orders/${payment.orderId}`,
      headers: issuer.bearer(ADMIN_ID, 'admin'),
    });
    expect(res.statusCode).toBe(200);
  });

  it('answers 404 until the payment exists', async () => {
    const res = await app.inject({
      url: `/payments/orders/${randomUUID()}`,
      headers: issuer.bearer(CUSTOMER_ID, 'customer'),
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('validates the order id', async () => {
    const res = await app.inject({
      url: '/payments/orders/not-a-uuid',
      headers: issuer.bearer(CUSTOMER_ID, 'customer'),
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      error: { code: 'validation_failed', fields: { orderId: expect.any(String) } },
    });
  });
});

describe('POST /payments/orders/:orderId/confirm', () => {
  const confirm = (orderId: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({
      method: 'POST',
      url: `/payments/orders/${orderId}/confirm`,
      headers,
      ...(payload ? { payload } : {}),
    });

  it('answers a declined test card with 402 and changes nothing', async () => {
    const payment = addPayment();
    const res = await confirm(payment.orderId, issuer.bearer(CUSTOMER_ID, 'customer'), {
      outcome: 'decline',
    });
    expect(res.statusCode).toBe(402);
    expect(res.json()).toMatchObject({ error: { code: 'card_declined' } });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('only lets the order owner pay', async () => {
    const payment = addPayment();
    expect(
      (
        await confirm(payment.orderId, issuer.bearer(OTHER_CUSTOMER_ID, 'customer'), {
          outcome: 'success',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await confirm(payment.orderId, issuer.bearer(ADMIN_ID, 'admin'), { outcome: 'success' }))
        .statusCode,
    ).toBe(403);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('needs an outcome with the fake provider', async () => {
    const payment = addPayment();
    const res = await confirm(payment.orderId, issuer.bearer(CUSTOMER_ID, 'customer'));
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: { fields: { outcome: expect.any(String) } } });
  });

  it('rejects an unknown outcome', async () => {
    const payment = addPayment();
    const res = await confirm(payment.orderId, issuer.bearer(CUSTOMER_ID, 'customer'), {
      outcome: 'maybe',
    });
    expect(res.statusCode).toBe(422);
  });

  it('returns the payment unchanged when it is already paid', async () => {
    const payment = addPayment({ status: 'succeeded' });
    const res = await confirm(payment.orderId, issuer.bearer(CUSTOMER_ID, 'customer'), {
      outcome: 'success',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'succeeded' });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('refuses to take money for a cancelled order', async () => {
    const payment = addPayment({ status: 'canceled', cancellationReason: 'payment_timeout' });
    const res = await confirm(payment.orderId, issuer.bearer(CUSTOMER_ID, 'customer'), {
      outcome: 'success',
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: { code: 'payment_canceled' } });
  });
});

describe('GET /admin/payments', () => {
  it('is for admins only', async () => {
    const res = await app.inject({
      url: '/admin/payments',
      headers: issuer.bearer(CUSTOMER_ID, 'customer'),
    });
    expect(res.statusCode).toBe(403);
  });

  it('returns a page of payments', async () => {
    const payment = addPayment();
    const res = await app.inject({
      url: '/admin/payments?page=1&pageSize=10',
      headers: issuer.bearer(ADMIN_ID, 'admin'),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [
        expect.objectContaining({
          orderId: payment.orderId,
          customerId: CUSTOMER_ID,
          refundedAmount: 0,
        }),
      ],
      page: 1,
      pageSize: 10,
      total: 1,
    });
  });

  it('limits the page size', async () => {
    const res = await app.inject({
      url: '/admin/payments?pageSize=500',
      headers: issuer.bearer(ADMIN_ID, 'admin'),
    });
    expect(res.statusCode).toBe(422);
  });
});

describe('POST /payments/webhooks/stripe', () => {
  const payload = JSON.stringify({
    id: 'evt_1',
    object: 'event',
    type: 'payment_intent.succeeded',
    data: { object: { id: 'pi_1', object: 'payment_intent' } },
  });

  it('rejects a bad signature with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/payments/webhooks/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=bad' },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'invalid_signature' } });
  });

  it('hands a verified event to the service, without a token', async () => {
    const onWebhook = vi.spyOn(service, 'onWebhook').mockResolvedValue();
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
    const res = await app.inject({
      method: 'POST',
      url: '/payments/webhooks/stripe',
      headers: { 'content-type': 'application/json; charset=utf-8', 'stripe-signature': signature },
      payload,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ received: true });
    expect(onWebhook).toHaveBeenCalledWith({
      kind: 'intent_succeeded',
      eventId: 'evt_1',
      intentId: 'pi_1',
    });
  });

  it('is switched off without a webhook secret', async () => {
    const plain = await buildApp({
      logger: silentLogger,
      version: 'test',
      auth: new TokenVerifier(issuer.jwksUrl),
      service,
    });
    const res = await plain.inject({
      method: 'POST',
      url: '/payments/webhooks/stripe',
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('GET /openapi.json', () => {
  it('describes the public endpoints', async () => {
    const res = await app.inject({ url: '/openapi.json' });
    expect(res.statusCode).toBe(200);
    const spec = res.json<{ openapi: string; paths: Record<string, unknown> }>();
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths).sort()).toEqual([
      '/admin/payments',
      '/payments/orders/{orderId}',
      '/payments/orders/{orderId}/confirm',
      '/payments/webhooks/stripe',
    ]);
  });
});
