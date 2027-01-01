import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SERVICE_NAMES, type ServiceName } from '../src/config.js';
import { PROXY_ROUTES } from '../src/proxy/routes.js';
import { testApp } from './helpers/app.js';
import { startTokenFactory, type TokenFactory } from './helpers/tokens.js';
import { startUpstream, type FakeUpstream } from './helpers/upstream.js';

let tokens: TokenFactory;
let upstreams: Record<ServiceName, FakeUpstream>;
let app: FastifyInstance;

beforeAll(async () => {
  tokens = await startTokenFactory();
  const started = await Promise.all(SERVICE_NAMES.map((name) => startUpstream(name)));
  upstreams = Object.fromEntries(SERVICE_NAMES.map((name, i) => [name, started[i]])) as Record<
    ServiceName,
    FakeUpstream
  >;
  app = await testApp({
    env: {
      AUTH_JWKS_URL: tokens.jwksUrl,
      AUTH_URL: upstreams.auth.url,
      RESTAURANT_URL: upstreams.restaurant.url,
      ORDER_URL: upstreams.order.url,
      PAYMENT_URL: upstreams.payment.url,
      DELIVERY_URL: upstreams.delivery.url,
      NOTIFICATION_URL: upstreams.notification.url,
    },
  });
});

afterAll(async () => {
  await app.close();
  await Promise.all([...Object.values(upstreams).map((u) => u.close()), tokens.close()]);
});

/** Sends a signed-in admin's GET through the real gateway and returns the answer. */
async function get(url: string) {
  const res = await app.inject({
    method: 'GET',
    url,
    headers: { authorization: `Bearer ${tokens.token({ role: 'admin' })}` },
  });
  return { status: res.statusCode, body: res.json<Record<string, unknown>>() };
}

describe('proxy routes', () => {
  it.each([
    ['/api/auth/login', 'auth', '/auth/login'],
    ['/api/restaurants', 'restaurant', '/restaurants'],
    [
      '/api/restaurants/pizza-bar?lat=44.8&lng=20.4',
      'restaurant',
      '/restaurants/pizza-bar?lat=44.8&lng=20.4',
    ],
    ['/api/partner/menu/items/7', 'restaurant', '/partner/menu/items/7'],
    ['/api/media/restaurants/r-1/p-1.webp', 'restaurant', '/media/restaurants/r-1/p-1.webp'],
    ['/api/orders/quote', 'order', '/orders/quote'],
    ['/api/payments/orders/42/confirm', 'payment', '/payments/orders/42/confirm'],
    ['/api/courier/me', 'delivery', '/courier/me'],
    ['/api/deliveries/orders/42', 'delivery', '/deliveries/orders/42'],
    ['/api/admin/orders/stats', 'order', '/admin/orders/stats'],
    ['/api/admin/payments?page=2', 'payment', '/admin/payments?page=2'],
    ['/api/admin/restaurants', 'restaurant', '/admin/restaurants'],
    ['/api/admin/couriers', 'delivery', '/admin/couriers'],
    ['/api/admin/users?role=courier', 'auth', '/auth/admin/users?role=courier'],
  ])('%s goes to %s as %s', async (url, service, upstreamUrl) => {
    expect(await get(url)).toEqual({ status: 200, body: { service, url: upstreamUrl } });
  });

  it('sends plain requests to the WebSocket path on to the notification service', async () => {
    const token = tokens.token();
    const res = await app.inject({ method: 'GET', url: `/api/ws?token=${token}` });
    expect(res.json()).toEqual({ service: 'notification', url: `/ws?token=${token}` });
  });

  it('does not match a prefix that is only the start of a word', async () => {
    expect((await get('/api/ordersx')).status).toBe(404);
    expect((await get('/api/authority')).status).toBe(404);
  });

  it('has no route to internal, metrics or health endpoints', async () => {
    for (const url of ['/api/internal/quotes', '/api/metrics', '/api/health/ready']) {
      expect(await get(url)).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } });
    }
  });

  it('never targets an upstream internal, metrics or health path', () => {
    for (const route of PROXY_ROUTES) {
      for (const forbidden of ['/internal', '/metrics', '/health']) {
        expect(route.target === forbidden || route.target.startsWith(`${forbidden}/`)).toBe(false);
      }
    }
  });
});
