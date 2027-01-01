import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, type Client, eventually, login, register, request } from '../src/api.js';
import { LiveFeed } from '../src/live.js';

// Drives the whole platform through the public gateway, the same way the web
// app and the courier app do: customer → payment → kitchen → courier → delivered,
// plus the compensating paths of the saga.

interface GeoPoint {
  lat: number;
  lng: number;
}
interface Restaurant {
  id: string;
  slug: string;
  name: string;
  minOrder: number;
  address: { line: string; location: GeoPoint };
  menu: { id: string; name: string; items: { id: string; price: number; available: boolean }[] }[];
}
interface Quote {
  subtotal: number;
  deliveryFee: number;
  serviceFee: number;
  discount: number;
  total: number;
  currency: string;
}
interface Order extends Quote {
  id: string;
  status: string;
  cancellationReason: string | null;
  refundStatus: 'none' | 'pending' | 'refunded';
  courier: { id: string; name: string } | null;
  timeline: { step: string; at: string }[];
}
interface Payment {
  status: string;
  amount: number;
  provider: 'fake' | 'stripe';
}
interface BoardOrder {
  orderId: string;
  status: string;
}
interface Delivery {
  deliveryId: string;
  status: string;
}

// Zgara 27 is open around the clock in the demo data, so the test never
// depends on the time of day it runs.
const RESTAURANT_SLUG = 'zgara-27';
const OWNER_EMAIL = 'zgara-27@partners.dashly.test';
const DROPOFF = {
  line: 'Rr. Fehmi Agani 20, Prishtinë',
  location: { lat: 42.6571, lng: 21.1607 },
  notes: 'Second floor, ring twice',
};

let customer: Client;
let courier: Client;
let owner: Client;
let restaurant: Restaurant;

function orderBody(promoCode?: string) {
  const items = restaurant.menu.flatMap((c) => c.items).filter((i) => i.available);
  const first = items[0]!;
  // Enough of the first dish to clear the minimum order.
  const quantity = Math.max(1, Math.ceil(restaurant.minOrder / first.price));
  return {
    restaurantId: restaurant.id,
    items: [{ menuItemId: first.id, quantity, notes: 'No onions' }],
    deliveryAddress: DROPOFF,
    ...(promoCode ? { promoCode } : {}),
  };
}

async function placeOrder(promoCode?: string): Promise<Order> {
  return customer.post<Order>('/api/orders', orderBody(promoCode), {
    'idempotency-key': randomUUID(),
  });
}

function orderIn(id: string, ...statuses: string[]) {
  return async () => {
    const order = await customer.get<Order>(`/api/orders/${id}`);
    return statuses.includes(order.status) ? order : undefined;
  };
}

async function payWithTestCard(orderId: string): Promise<void> {
  const payment = await eventually('the payment to be created', () =>
    customer.get<Payment>(`/api/payments/orders/${orderId}`),
  );
  expect(payment.status).toBe('requires_payment');
  await customer.post(`/api/payments/orders/${orderId}/confirm`, { outcome: 'success' });
}

async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).status).toBe(status);
  expect((err as ApiError).code).toBe(code);
}

beforeAll(async () => {
  restaurant = await request<Restaurant>('GET', `/api/restaurants/${RESTAURANT_SLUG}`);
  [customer, courier, owner] = await Promise.all([
    register('customer'),
    register('courier'),
    login(OWNER_EMAIL),
  ]);

  // Put the test courier right at the restaurant so the dispatcher offers it
  // the delivery before any simulated courier.
  await courier.get('/api/courier/me');
  await courier.post('/api/courier/status', {
    online: true,
    location: restaurant.address.location,
    vehicle: 'scooter',
  });
});

afterAll(async () => {
  await courier?.post('/api/courier/status', { online: false }).catch(() => undefined);
});

describe('happy path', () => {
  let order: Order;
  let feed: LiveFeed;

  afterAll(() => feed?.close());

  it('prices the cart on the server and applies the first-order promo', async () => {
    const quote = await customer.post<Quote>('/api/orders/quote', orderBody('WELCOME10'));

    expect(quote.currency).toBe('EUR');
    expect(quote.discount).toBe(Math.round(quote.subtotal * 0.1));
    expect(quote.serviceFee).toBeGreaterThanOrEqual(40);
    expect(quote.serviceFee).toBeLessThanOrEqual(200);
    expect(quote.total).toBe(
      quote.subtotal + quote.deliveryFee + quote.serviceFee - quote.discount,
    );
  });

  it('places the order once, even when the request is retried', async () => {
    const key = randomUUID();
    const body = orderBody('WELCOME10');
    order = await customer.post<Order>('/api/orders', body, { 'idempotency-key': key });
    const retried = await customer.post<Order>('/api/orders', body, { 'idempotency-key': key });

    expect(order.status).toBe('pending_payment');
    expect(retried.id).toBe(order.id);
    await expectApiError(
      customer.post('/api/orders', orderBody(), { 'idempotency-key': key }),
      409,
      'idempotency_key_reused',
    );

    feed = await LiveFeed.open(customer.token, `order:${order.id}`);
  });

  it('keeps the order unpaid when the card is declined, then accepts payment', async () => {
    await eventually('the payment to be created', () =>
      customer.get<Payment>(`/api/payments/orders/${order.id}`),
    );
    await expectApiError(
      customer.post(`/api/payments/orders/${order.id}/confirm`, { outcome: 'decline' }),
      402,
      'card_declined',
    );
    await payWithTestCard(order.id);

    const paid = await eventually('the order to be paid', orderIn(order.id, 'paid'));
    expect(paid.timeline.map((t) => t.step)).toContain('paid');
  });

  it('shows the order on the kitchen board and moves it to preparing on accept', async () => {
    await eventually('the order on the kitchen board', async () => {
      const board = await owner.get<BoardOrder[] | { items: BoardOrder[] }>(
        '/api/partner/orders?scope=active',
      );
      const rows = Array.isArray(board) ? board : board.items;
      return rows.find((r) => r.orderId === order.id && r.status === 'new');
    });
    await owner.post(`/api/partner/orders/${order.id}/accept`, { prepTimeMinutes: 10 });

    await eventually('the order to be preparing', orderIn(order.id, 'preparing'));
  });

  it('offers the delivery to the nearest courier, who accepts it', async () => {
    const delivery = await eventually('a courier offer', async () => {
      const d = await customer.get<Delivery>(`/api/deliveries/orders/${order.id}`);
      return d.status === 'offered' ? d : undefined;
    });
    await courier.post(`/api/courier/offers/${delivery.deliveryId}/accept`);

    const assigned = await eventually('the courier on the order', async () => {
      const o = await customer.get<Order>(`/api/orders/${order.id}`);
      return o.courier ? o : undefined;
    });
    expect(assigned.courier?.id).toBe(courier.user.id);
  });

  it('does not let the courier pick up food that is not ready', async () => {
    const { deliveryId } = await customer.get<Delivery>(`/api/deliveries/orders/${order.id}`);
    await expectApiError(
      courier.post(`/api/courier/deliveries/${deliveryId}/pickup`),
      409,
      'food_not_ready',
    );
  });

  it('delivers the order after the kitchen marks it ready', async () => {
    await owner.post(`/api/partner/orders/${order.id}/ready`);
    await eventually('the order to be ready', orderIn(order.id, 'ready_for_pickup'));

    const { deliveryId } = await customer.get<Delivery>(`/api/deliveries/orders/${order.id}`);
    await eventually('the pickup to be accepted', () =>
      courier.post(`/api/courier/deliveries/${deliveryId}/pickup`).then(() => true),
    );
    await eventually('the order to be picked up', orderIn(order.id, 'picked_up'));

    await courier.post('/api/courier/location', { ...DROPOFF.location, heading: 90 });
    await courier.post(`/api/courier/deliveries/${deliveryId}/deliver`);

    const delivered = await eventually('the order to be delivered', orderIn(order.id, 'delivered'));
    expect(delivered.timeline.map((t) => t.step)).toEqual(
      expect.arrayContaining([
        'placed',
        'paid',
        'accepted',
        'courier_assigned',
        'ready',
        'picked_up',
        'delivered',
      ]),
    );

    // The kitchen's own copy follows too: off the live board, into its history.
    await eventually('the order in the kitchen history', async () => {
      const history = await owner.get<{ items: BoardOrder[] }>(
        '/api/partner/orders?scope=history&pageSize=50',
      );
      return history.items.find((r) => r.orderId === order.id && r.status === 'delivered');
    });
  });

  it('pushed live updates to the customer over the WebSocket', async () => {
    await eventually('the delivered event on the socket', () =>
      Promise.resolve(feed.types().includes('delivery.delivered') ? true : undefined),
    );
    expect(feed.types()).toEqual(
      expect.arrayContaining([
        'payment.succeeded',
        'order.status_changed',
        'delivery.location_updated',
      ]),
    );
  });
});

describe('saga compensation', () => {
  it('refunds the customer when the restaurant rejects a paid order', async () => {
    const order = await placeOrder();
    await payWithTestCard(order.id);
    await eventually('the order to be paid', orderIn(order.id, 'paid'));
    await eventually('the order on the kitchen board', async () => {
      const board = await owner.get<BoardOrder[] | { items: BoardOrder[] }>(
        '/api/partner/orders?scope=active',
      );
      const rows = Array.isArray(board) ? board : board.items;
      return rows.find((r) => r.orderId === order.id);
    });

    await owner.post(`/api/partner/orders/${order.id}/reject`, { reason: 'Grill is down' });

    const refunded = await eventually('the refund to complete', async () => {
      const o = await customer.get<Order>(`/api/orders/${order.id}`);
      return o.status === 'cancelled' && o.refundStatus === 'refunded' ? o : undefined;
    });
    expect(refunded.cancellationReason).toBe('restaurant_rejected');
    expect(refunded.timeline.map((t) => t.step)).toEqual(
      expect.arrayContaining(['paid', 'cancelled', 'refunded']),
    );
    const payment = await customer.get<Payment>(`/api/payments/orders/${order.id}`);
    expect(payment.status).toBe('refunded');
  });

  it('cancels an unpaid order without a refund and voids its payment', async () => {
    const order = await placeOrder();
    await eventually('the payment to be created', () =>
      customer.get<Payment>(`/api/payments/orders/${order.id}`),
    );

    await customer.post(`/api/orders/${order.id}/cancel`);

    const cancelled = await eventually('the order to be cancelled', orderIn(order.id, 'cancelled'));
    expect(cancelled.refundStatus).toBe('none');
    await eventually('the payment to be voided', async () => {
      const p = await customer.get<Payment>(`/api/payments/orders/${order.id}`);
      return p.status === 'canceled' ? p : undefined;
    });
    // A late payment attempt must not go through.
    await expect(
      customer.post(`/api/payments/orders/${order.id}/confirm`, { outcome: 'success' }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it('does not let a customer read someone else’s order', async () => {
    const order = await placeOrder();
    const stranger = await register('customer');
    await expectApiError(stranger.get(`/api/orders/${order.id}`), 404, 'order_not_found');
    await customer.post(`/api/orders/${order.id}/cancel`);
  });
});
