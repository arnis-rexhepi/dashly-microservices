import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Client, eventually, register, request } from '../src/api.js';

// Stops a service in the middle of an order and checks the platform recovers on
// its own once the service is back. It restarts Docker Compose containers, so it
// only runs when asked: E2E_CHAOS=1 pnpm test:e2e
const enabled = process.env.E2E_CHAOS === '1';

function compose(...args: string[]): void {
  execFileSync('docker', ['compose', ...args], { stdio: 'inherit' });
}

interface Restaurant {
  id: string;
  minOrder: number;
  menu: { items: { id: string; price: number; available: boolean }[] }[];
}
interface Order {
  id: string;
  status: string;
}

describe.runIf(enabled)('chaos: a service goes down mid-order', () => {
  let customer: Client;
  let restaurant: Restaurant;

  beforeAll(async () => {
    restaurant = await request<Restaurant>('GET', '/api/restaurants/zgara-27');
    customer = await register('customer');
  });

  afterAll(() => {
    compose('start', 'payment');
  });

  it('keeps the order event in RabbitMQ while payment is down and catches up after', async () => {
    compose('stop', 'payment');

    const item = restaurant.menu.flatMap((c) => c.items).find((i) => i.available)!;
    const order = await customer.post<Order>(
      '/api/orders',
      {
        restaurantId: restaurant.id,
        items: [{ menuItemId: item.id, quantity: Math.ceil(restaurant.minOrder / item.price) }],
        deliveryAddress: {
          line: 'Bulevardi Nëna Terezë 21, Prishtinë',
          location: { lat: 42.6596, lng: 21.1615 },
        },
      },
      { 'idempotency-key': randomUUID() },
    );
    // The order service does not need payment to be up: the order is saved and
    // order.created waits in the outbox / payment's queue.
    expect(order.status).toBe('pending_payment');

    compose('start', 'payment');

    const payment = await eventually(
      'payment to process the queued order.created',
      () => customer.get<{ status: string }>(`/api/payments/orders/${order.id}`),
      90_000,
      1_000,
    );
    expect(payment.status).toBe('requires_payment');

    await customer.post(`/api/payments/orders/${order.id}/confirm`, { outcome: 'success' });
    await eventually('the order to be paid', async () => {
      const o = await customer.get<Order>(`/api/orders/${order.id}`);
      return o.status === 'paid' ? o : undefined;
    });
    await customer.post(`/api/orders/${order.id}/cancel`);
  });
});
