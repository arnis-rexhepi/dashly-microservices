import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, TEST_INTERNAL_TOKEN, type TestApp } from './support/app.js';
import { IDS } from './support/fakes.js';

// The search document is rebuilt with SQL; the fake database has no tables.
vi.mock('../src/db/search-document.js', () => ({ refreshSearchDocument: () => Promise.resolve() }));

let t: TestApp;
beforeEach(async () => {
  await t?.app.close();
  t = await createTestApp();
});
afterAll(async () => {
  await t.app.close();
});

/** The parts of a JSON response these tests look at. */
interface ResponseBody {
  error: { code: string; message: string; fields?: Record<string, string>; requestId?: string };
  items: { orderId: string; distanceMeters?: number }[];
  paths: Record<string, unknown>;
  [key: string]: unknown;
}

const as = (user: string) => ({ authorization: `Bearer ${user}` });
const internal = { 'x-internal-token': TEST_INTERNAL_TOKEN };

async function call(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  options: { user?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const response = await t.app.inject({
    method,
    url,
    headers: {
      ...(options.user ? as(options.user) : {}),
      'x-request-id': 'test-request-0001',
      ...options.headers,
    },
    ...(options.body !== undefined ? { payload: options.body as object } : {}),
  });
  return {
    status: response.statusCode,
    body: response.json<ResponseBody>(),
    headers: response.headers,
  };
}

describe('error shape', () => {
  it('returns validation failures as 422 with one message per field and the request id', async () => {
    const { status, body, headers } = await call(
      'GET',
      '/restaurants?pageSize=500&openNow=maybe&extra=1',
    );
    expect(status).toBe(422);
    expect(body).toEqual({
      error: {
        code: 'validation_failed',
        message: 'Some fields are invalid.',
        fields: {
          pageSize: 'must not be greater than 50',
          openNow: 'must be a boolean value',
          extra: 'is not allowed',
        },
        requestId: 'test-request-0001',
      },
    });
    expect(headers['x-request-id']).toBe('test-request-0001');
  });

  it('asks for a location when sorting by distance', async () => {
    const { status, body } = await call('GET', '/restaurants?sort=distance');
    expect(status).toBe(422);
    expect(body.error.fields).toHaveProperty('lat');
  });

  it('answers unknown routes with the same shape', async () => {
    const { status, body } = await call('GET', '/nope');
    expect(status).toBe(404);
    expect(body.error.code).toBe('not_found');
  });

  it('flattens nested body errors into dotted paths', async () => {
    const { status, body } = await call('POST', '/internal/quotes', {
      headers: internal,
      body: { restaurantId: 'not-a-uuid', items: [{ menuItemId: IDS.itemA, quantity: 0 }] },
    });
    expect(status).toBe(422);
    expect(body.error.fields).toEqual({
      restaurantId: 'must be a UUID',
      'items.0.quantity': 'must not be less than 1',
    });
  });
});

describe('public routes', () => {
  it('lists restaurants in the paginated shape', async () => {
    const { status, body } = await call('GET', '/restaurants?lat=42.66&lng=21.16&sort=distance');
    expect(status).toBe(200);
    expect(body).toMatchObject({ page: 1, pageSize: 20, total: 2 });
    expect(body.items[0]).toHaveProperty('distanceMeters');
  });

  it('serves the OpenAPI document', async () => {
    const { status, body } = await call('GET', '/openapi.json');
    expect(status).toBe(200);
    expect(Object.keys(body.paths)).toContain('/partner/orders/{orderId}/accept');
    expect(Object.keys(body.paths)).not.toContain('/internal/quotes');
  });

  it('prices a quote', async () => {
    const { status, body } = await call('POST', '/internal/quotes', {
      headers: internal,
      body: { restaurantId: IDS.restaurantA, items: [{ menuItemId: IDS.itemA, quantity: 2 }] },
    });
    expect(status).toBe(200);
    expect(body.subtotal).toBe(800);
  });

  it('refuses a dish from another restaurant in a quote', async () => {
    const { status, body } = await call('POST', '/internal/quotes', {
      headers: internal,
      body: { restaurantId: IDS.restaurantA, items: [{ menuItemId: IDS.itemB, quantity: 1 }] },
    });
    expect(status).toBe(422);
    expect(body.error).toMatchObject({
      code: 'item_unavailable',
      fields: { 'items.0.menuItemId': 'Not on this menu' },
    });
  });
});

describe('who may call what', () => {
  it('refuses a quote without the internal key, even from a signed-in customer', async () => {
    const quote = {
      restaurantId: IDS.restaurantA,
      items: [{ menuItemId: IDS.itemA, quantity: 1 }],
    };
    const missing = await call('POST', '/internal/quotes', { user: 'customer', body: quote });
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('unauthorized');
  });

  it('refuses a quote with the wrong internal key', async () => {
    const quote = {
      restaurantId: IDS.restaurantA,
      items: [{ menuItemId: IDS.itemA, quantity: 1 }],
    };
    const wrong = await call('POST', '/internal/quotes', {
      headers: { 'x-internal-token': 'not-the-key' },
      body: quote,
    });
    expect(wrong.status).toBe(401);
  });

  it('needs a token on partner routes', async () => {
    expect((await call('GET', '/partner/restaurant')).status).toBe(401);
  });

  it('refuses other roles with 403', async () => {
    const { status, body } = await call('GET', '/partner/orders', { user: 'customer' });
    expect(status).toBe(403);
    expect(body.error.code).toBe('forbidden');
    expect((await call('GET', '/admin/restaurants', { user: 'owner-a' })).status).toBe(403);
  });

  it('lets admins list every restaurant', async () => {
    const { status, body } = await call('GET', '/admin/restaurants', { user: 'admin' });
    expect(status).toBe(200);
    expect(body.total).toBe(2);
  });

  it('allows bigger pages on admin lists than on the public list', async () => {
    const big = await call('GET', '/admin/restaurants?pageSize=80', { user: 'admin' });
    expect(big.status).toBe(200);
    expect(big.body).toMatchObject({ page: 1, pageSize: 80 });

    const tooBig = await call('GET', '/admin/restaurants?pageSize=101', { user: 'admin' });
    expect(tooBig.status).toBe(422);
    expect(tooBig.body.error.fields).toEqual({ pageSize: 'must not be greater than 100' });
  });

  it('answers restaurant_not_found before a partner created their restaurant', async () => {
    const { status, body } = await call('GET', '/partner/restaurant', { user: 'owner-none' });
    expect(status).toBe(404);
    expect(body.error.code).toBe('restaurant_not_found');
  });

  it("hides another restaurant's dishes and categories (404)", async () => {
    expect(
      (
        await call('PATCH', `/partner/menu/items/${IDS.itemB}`, {
          user: 'owner-a',
          body: { price: 1 },
        })
      ).status,
    ).toBe(404);
    expect(
      (await call('DELETE', `/partner/menu/items/${IDS.itemB}`, { user: 'owner-a' })).status,
    ).toBe(404);
    expect(
      (
        await call('PATCH', `/partner/menu/categories/${IDS.categoryB}`, {
          user: 'owner-a',
          body: { name: 'Mine' },
        })
      ).status,
    ).toBe(404);
    expect(t.menus.items.find((i) => i.id === IDS.itemB)?.price).toBe(400);
  });

  it("does not let a dish move into another restaurant's category", async () => {
    const { status, body } = await call('PATCH', `/partner/menu/items/${IDS.itemA}`, {
      user: 'owner-a',
      body: { categoryId: IDS.categoryB },
    });
    expect(status).toBe(422);
    expect(body.error.fields).toEqual({ categoryId: 'is not a category of your menu' });
  });

  it("hides another restaurant's orders (404)", async () => {
    const { status } = await call('POST', `/partner/orders/${IDS.orderOfB}/accept`, {
      user: 'owner-a',
      body: { prepTimeMinutes: 20 },
    });
    expect(status).toBe(404);
    expect(t.board.rows.get(IDS.orderOfB)?.status).toBe('new');
  });
});

describe('partner menu', () => {
  it('edits its own dish and marks it sold out', async () => {
    const { status, body } = await call('PATCH', `/partner/menu/items/${IDS.itemA}`, {
      user: 'owner-a',
      body: { available: false },
    });
    expect(status).toBe(200);
    expect(body.available).toBe(false);
  });

  it('refuses null for a field that cannot be empty', async () => {
    const { status, body } = await call('PATCH', `/partner/menu/items/${IDS.itemA}`, {
      user: 'owner-a',
      body: { name: null },
    });
    expect(status).toBe(422);
    expect(body.error.fields).toEqual({ name: 'must not be empty' });
  });

  it('will not delete a category that still has dishes', async () => {
    const { status, body } = await call('DELETE', `/partner/menu/categories/${IDS.categoryA}`, {
      user: 'owner-a',
    });
    expect(status).toBe(409);
    expect(body.error.code).toBe('category_not_empty');
  });

  it('answers 404 for an id that is not a UUID', async () => {
    expect((await call('DELETE', '/partner/menu/items/123', { user: 'owner-a' })).status).toBe(404);
  });
});

describe('partner restaurant', () => {
  const profile = {
    name: 'Zgara Çarshia',
    cuisines: ['grill'],
    address: {
      line: 'Bulevardi Nëna Terezë 21, Prishtinë',
      location: { lat: 42.6596, lng: 21.1615 },
    },
    priceLevel: 2,
    deliveryFee: 150,
    minOrder: 800,
    prepTimeMinutes: 20,
    openingHours: [{ day: 1, open: '10:00', close: '02:00' }],
  };

  it('creates the restaurant once and announces it', async () => {
    const { status, body } = await call('POST', '/partner/restaurant', {
      user: 'owner-none',
      body: profile,
    });
    expect(status).toBe(201);
    expect(body).toMatchObject({ slug: 'zgara-carshia', isAcceptingOrders: true, menu: [] });
    expect(t.db.outboxRows.map((r) => r.routingKey)).toEqual(['restaurant.created.v1']);

    const again = await call('POST', '/partner/restaurant', { user: 'owner-none', body: profile });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('restaurant_exists');
  });

  it('validates opening hours', async () => {
    const { status, body } = await call('POST', '/partner/restaurant', {
      user: 'owner-none',
      body: { ...profile, openingHours: [{ day: 7, open: '25:00', close: '10:00' }] },
    });
    expect(status).toBe(422);
    expect(body.error.fields).toMatchObject({ 'openingHours.0.day': 'must not be greater than 6' });
  });
});

describe('order board', () => {
  it('accepts a new order and writes the event in the same transaction', async () => {
    const { status, body } = await call('POST', `/partner/orders/${IDS.orderNew}/accept`, {
      user: 'owner-a',
      body: { prepTimeMinutes: 20 },
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: 'preparing', readyBy: '2026-12-21T11:20:00.000Z' });
    expect(t.db.outboxRows).toHaveLength(1);
    expect(t.db.outboxRows[0]?.routingKey).toBe('restaurant.order_accepted.v1');
  });

  it('refuses a preparation time outside 5–90 minutes', async () => {
    const { status, body } = await call('POST', `/partner/orders/${IDS.orderNew}/accept`, {
      user: 'owner-a',
      body: { prepTimeMinutes: 3 },
    });
    expect(status).toBe(422);
    expect(body.error.fields).toEqual({ prepTimeMinutes: 'must not be less than 5' });
  });

  it('answers 409 invalid_order_state for a wrong state or a missed deadline, and writes nothing', async () => {
    const accepted = await call('POST', `/partner/orders/${IDS.orderPreparing}/accept`, {
      user: 'owner-a',
      body: { prepTimeMinutes: 20 },
    });
    expect(accepted.status).toBe(409);
    expect(accepted.body.error.code).toBe('invalid_order_state');
    expect(
      (
        await call('POST', `/partner/orders/${IDS.orderLate}/accept`, {
          user: 'owner-a',
          body: { prepTimeMinutes: 20 },
        })
      ).status,
    ).toBe(409);
    expect(
      (await call('POST', `/partner/orders/${IDS.orderNew}/ready`, { user: 'owner-a' })).status,
    ).toBe(409);
    expect(t.db.outboxRows).toHaveLength(0);
  });

  it('rejects with a reason and marks ready', async () => {
    const rejected = await call('POST', `/partner/orders/${IDS.orderNew}/reject`, {
      user: 'owner-a',
      body: { reason: 'Out of lamb' },
    });
    expect(rejected.body).toMatchObject({ status: 'rejected', cancellationReason: 'Out of lamb' });
    const ready = await call('POST', `/partner/orders/${IDS.orderPreparing}/ready`, {
      user: 'owner-a',
    });
    expect(ready.body.status).toBe('ready');
    expect(t.db.outboxRows.map((r) => r.routingKey)).toEqual([
      'restaurant.order_rejected.v1',
      'restaurant.order_ready.v1',
    ]);
  });

  it('lists active orders and history separately', async () => {
    const active = await call('GET', '/partner/orders', { user: 'owner-a' });
    expect(active.body.items.map((o) => o.orderId)).toContain(IDS.orderNew);
    expect(active.body.items.map((o) => o.orderId)).not.toContain(IDS.orderOfB);
    const history = await call('GET', '/partner/orders?scope=history', { user: 'owner-a' });
    expect(history.body).toMatchObject({ items: [], total: 0 });
  });
});
