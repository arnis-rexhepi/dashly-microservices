import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testApp } from './helpers/app.js';
import { startTokenFactory, type TokenFactory } from './helpers/tokens.js';
import { startUpstream, type FakeUpstream } from './helpers/upstream.js';

let tokens: TokenFactory;
let auth: FakeUpstream;
let order: FakeUpstream;
let restaurant: FakeUpstream;
let app: FastifyInstance;

beforeAll(async () => {
  tokens = await startTokenFactory();
  [auth, order, restaurant] = await Promise.all([
    startUpstream('auth'),
    startUpstream('order'),
    // Reads photo uploads like the real restaurant service does.
    startUpstream('restaurant', (upstream) => {
      upstream.addContentTypeParser(
        /^image\//,
        { parseAs: 'buffer', bodyLimit: 16 * 1024 * 1024 },
        (_request, body, done) => done(null, { bytes: (body as Buffer).length }),
      );
    }),
  ]);
  app = await testApp({
    env: {
      AUTH_JWKS_URL: tokens.jwksUrl,
      AUTH_URL: auth.url,
      ORDER_URL: order.url,
      RESTAURANT_URL: restaurant.url,
    },
  });
});

afterAll(async () => {
  await app.close();
  await Promise.all([auth.close(), order.close(), restaurant.close(), tokens.close()]);
});

beforeEach(() => {
  for (const upstream of [auth, order, restaurant]) upstream.seen.length = 0;
});

const bearer = (role = 'customer', sub = 'user-1') => ({
  authorization: `Bearer ${tokens.token({ role, sub })}`,
});

describe('proxying', () => {
  it('rewrites the prefix and forwards Authorization and the request id', async () => {
    const headers = { ...bearer(), 'x-request-id': 'trace-me-123456' };
    const res = await app.inject({ method: 'GET', url: '/api/orders/42?expand=items', headers });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ service: 'order', url: '/orders/42?expand=items' });
    expect(res.headers['x-request-id']).toBe('trace-me-123456');
    const [seen] = order.seen;
    expect(seen?.headers.authorization).toBe(headers.authorization);
    expect(seen?.headers['x-request-id']).toBe('trace-me-123456');
  });

  it('creates a request id when the client sends none or an invalid one', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/orders',
      headers: { ...bearer(), 'x-request-id': 'bad id!' },
    });
    const id = res.headers['x-request-id'];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(order.seen[0]?.headers['x-request-id']).toBe(id);
  });

  it('forwards JSON bodies unchanged', async () => {
    const body = { restaurantId: 'r-1', items: [{ menuItemId: 'm-1', quantity: 2 }] };
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: bearer(),
      payload: body,
    });
    expect(res.statusCode).toBe(200);
    expect(order.seen[0]?.body).toEqual(body);
  });

  it('maps admin paths to their service', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/users?role=courier',
      headers: bearer('admin'),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ service: 'auth', url: '/auth/admin/users?role=courier' });
  });

  it('forwards cookies to the auth service only, and only it may set them', async () => {
    const cookie = { cookie: 'dashly_refresh=secret' };
    const login = await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: cookie });
    expect(auth.seen[0]?.headers.cookie).toBe('dashly_refresh=secret');
    expect(login.headers['set-cookie']).toBeDefined();

    const orders = await app.inject({
      method: 'GET',
      url: '/api/orders',
      headers: { ...bearer(), ...cookie },
    });
    expect(order.seen[0]?.headers.cookie).toBeUndefined();
    expect(orders.headers['set-cookie']).toBeUndefined();
    expect(orders.headers.server).toBeUndefined();
  });

  it('serves public routes without a token, and ignores a stale one there', async () => {
    const anonymous = await app.inject({ method: 'GET', url: '/api/restaurants?q=pizza' });
    expect(anonymous.statusCode).toBe(200);

    const stale = await app.inject({
      method: 'GET',
      url: '/api/restaurants',
      headers: { authorization: 'Bearer nope' },
    });
    expect(stale.statusCode).toBe(200);
  });

  it('adds security headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json()).toEqual({ status: 'up' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });
});

describe('auth at the edge', () => {
  it('answers 401 in the shared error shape without a token', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/orders' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: {
        code: 'unauthorized',
        message: expect.any(String),
        requestId: res.headers['x-request-id'],
      },
    });
    expect(order.seen).toHaveLength(0);
  });

  it('answers 401 for a token signed by someone else', async () => {
    const forged = tokens.token().replace(/\.[^.]+$/, '.AAAA');
    const res = await app.inject({
      method: 'GET',
      url: '/api/orders',
      headers: { authorization: `Bearer ${forged}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('answers 401 for an expired token', async () => {
    const expired = tokens.token({ expiresIn: -60 });
    const res = await app.inject({
      method: 'GET',
      url: '/api/orders',
      headers: { authorization: `Bearer ${expired}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('answers 403 when a non-admin calls an admin route', async () => {
    for (const url of ['/api/admin/orders', '/api/admin/system', '/api/admin/queues']) {
      const res = await app.inject({ method: 'GET', url, headers: bearer('customer') });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: { code: 'forbidden' } });
    }
    expect(order.seen).toHaveLength(0);
  });

  it('refuses paths that climb out of a public prefix', async () => {
    const encoded = await app.inject({
      method: 'GET',
      url: '/api/restaurants/x%2f..%2fadmin%2forders',
    });
    expect(encoded.statusCode).toBe(400);
    expect(encoded.json()).toMatchObject({ error: { code: 'invalid_path' } });

    // A client that normalises `..` itself lands on the admin path, which is not public.
    const normalised = await app.inject({ method: 'GET', url: '/api/restaurants/../admin/orders' });
    expect(normalised.statusCode).toBe(401);
    expect(restaurant.seen).toHaveLength(0);
  });

  it('forwards photo uploads up to 8 MB to the restaurant service', async () => {
    const photo = Buffer.alloc(3 * 1024 * 1024, 1);
    for (const url of ['/api/partner/restaurant/photo', '/api/partner/menu/items/item-1/photo']) {
      const res = await app.inject({
        method: 'POST',
        url,
        headers: { ...bearer('restaurant'), 'content-type': 'image/jpeg' },
        payload: photo,
      });
      expect(res.statusCode).toBe(200);
    }
    expect(restaurant.seen.map((seen) => [seen.url, seen.body])).toEqual([
      ['/partner/restaurant/photo', { bytes: photo.length }],
      ['/partner/menu/items/item-1/photo', { bytes: photo.length }],
    ]);
  });

  it('refuses photo uploads over 8 MB, and big bodies on other partner routes', async () => {
    const tooBig = await app.inject({
      method: 'POST',
      url: '/api/partner/restaurant/photo',
      headers: { ...bearer('restaurant'), 'content-type': 'image/jpeg' },
      payload: Buffer.alloc(8 * 1024 * 1024 + 1),
    });
    expect(tooBig.statusCode).toBe(413);
    expect(tooBig.json()).toMatchObject({ error: { code: 'payload_too_large' } });

    const notAnUpload = await app.inject({
      method: 'PATCH',
      url: '/api/partner/menu/items/item-1',
      headers: { ...bearer('restaurant'), 'content-type': 'image/jpeg' },
      payload: Buffer.alloc(2 * 1024 * 1024),
    });
    expect(notAnUpload.statusCode).toBe(413);
    expect(restaurant.seen).toHaveLength(0);
  });

  it('serves stored photos without a token', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/media/restaurants/r-1/p-1.webp',
    });
    expect(res.statusCode).toBe(200);
    expect(restaurant.seen[0]?.url).toBe('/media/restaurants/r-1/p-1.webp');
  });

  it('refuses bodies over the limit before forwarding them', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { ...bearer(), 'content-type': 'application/json' },
      payload: JSON.stringify({ notes: 'x'.repeat(1024 * 1024 + 1) }),
    });
    expect(res.statusCode).toBe(413);
    expect(order.seen).toHaveLength(0);
  });
});

describe('upstream failures', () => {
  it('answers 503 naming the service when it is down, without internals', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/payments/orders/42',
      headers: bearer(),
    });
    expect(res.statusCode).toBe(503);
    const body = res.json<{ error: { code: string; message: string } }>();
    expect(body.error.code).toBe('service_unavailable');
    expect(body.error.message).toContain('payment service');
    expect(res.body).not.toMatch(/ECONNREFUSED|stack|127\.0\.0\.1/);
  });
});

describe('CORS', () => {
  it('answers preflights for allowed origins with credentials', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/api/orders',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type,idempotency-key',
      },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-allow-headers']).toContain('Idempotency-Key');
    expect(order.seen).toHaveLength(0);
  });

  it('does not allow other origins', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/api/orders',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('gateway metrics', () => {
  it('counts upstream failures and edge rejections', async () => {
    const { registry } = await import('@dashly/node-kit');
    await app.inject({ method: 'GET', url: '/api/payments/orders/1', headers: bearer() });
    await app.inject({ method: 'GET', url: '/api/orders' });
    const text = await registry.metrics();
    expect(text).toMatch(/dashly_gateway_upstream_failures_total\{service="payment"\} [1-9]/);
    expect(text).toMatch(/dashly_gateway_auth_rejections_total\{reason="missing_token"\} [1-9]/);
  });
});
