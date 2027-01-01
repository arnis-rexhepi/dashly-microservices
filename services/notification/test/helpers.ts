import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { EventEnvelope, EventType } from '@dashly/contracts';
import { createLogger, type AuthUser } from '@dashly/node-kit';
import type { OrderSummary, UserRecord, AccessDirectory } from '../src/projections/repository.js';
import type { OrderFacts } from '../src/live/topics.js';
import type { OrderRouting } from '../src/live/routing.js';

const require = createRequire(import.meta.url);

/** Reads the example message for an event from the contracts package. */
export function example<T extends EventType>(type: T): EventEnvelope<T> {
  const path = require.resolve(`@dashly/contracts/examples/${type}.v1.json`);
  return JSON.parse(readFileSync(path, 'utf8')) as EventEnvelope<T>;
}

/** Ids used across the examples in packages/contracts/examples. */
export const IDS = {
  order: '0f8fad5b-d9cb-469f-a165-70867728950e',
  customer: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  restaurant: 'a3bb189e-8bf9-4888-9912-ace4e6543002',
  owner: 'e02fd0e4-00fd-490a-a8f4-5c8d8b8e0a51',
  courier: '16fd2706-8baf-433b-82eb-8c7fada847da',
  stranger: '5d3a8c1e-2b4f-4e6a-9c7d-1f2e3a4b5c6d',
  admin: '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
} as const;

// Tokens in the tests stay valid for an hour, far longer than any test runs.
const expiresAt = new Date(Date.now() + 60 * 60_000);

export const users = {
  customer: {
    id: IDS.customer,
    email: 'arta@example.com',
    name: 'Arta Krasniqi',
    role: 'customer',
    expiresAt,
  },
  owner: {
    id: IDS.owner,
    email: 'owner@example.com',
    name: 'Driton Gashi',
    role: 'restaurant',
    expiresAt,
  },
  courier: {
    id: IDS.courier,
    email: 'arben@example.com',
    name: 'Arben Berisha',
    role: 'courier',
    expiresAt,
  },
  stranger: {
    id: IDS.stranger,
    email: 'eve@example.com',
    name: 'Eve Mallory',
    role: 'customer',
    expiresAt,
  },
  admin: { id: IDS.admin, email: 'admin@example.com', name: 'Ops', role: 'admin', expiresAt },
} satisfies Record<string, AuthUser>;

/** A logger that prints nothing. */
export const silentLogger = createLogger('notification-test', 'silent');

/** In-memory projections with the shape of the real repository. */
export class FakeDirectory implements AccessDirectory {
  readonly users = new Map<string, UserRecord>();
  readonly restaurants = new Map<string, { ownerId: string; name: string }>();
  readonly orders = new Map<string, OrderSummary & { courierId: string | null }>();
  readonly remembered: AuthUser[] = [];

  /** The example world: Arta's order at Qebaptore te Sheshi, assigned to Arben. */
  static withExampleOrder(): FakeDirectory {
    const directory = new FakeDirectory();
    directory.users.set(IDS.customer, { ...users.customer });
    directory.restaurants.set(IDS.restaurant, { ownerId: IDS.owner, name: 'Qebaptore te Sheshi' });
    directory.orders.set(IDS.order, {
      orderId: IDS.order,
      customerId: IDS.customer,
      restaurantId: IDS.restaurant,
      courierId: IDS.courier,
      restaurantName: 'Qebaptore te Sheshi',
      items: [{ name: 'Qebapa, 10 pieces', quantity: 2, unitPrice: 400 }],
      total: 940,
      currency: 'EUR',
      deliveryAddress: 'Rr. Fehmi Agani 20, Prishtinë',
    });
    return directory;
  }

  orderFacts(orderId: string): Promise<OrderFacts | null> {
    const order = this.orders.get(orderId);
    if (!order) return Promise.resolve(null);
    return Promise.resolve({
      customerId: order.customerId,
      restaurantId: order.restaurantId,
      courierId: order.courierId,
      restaurantOwnerId: this.restaurants.get(order.restaurantId)?.ownerId ?? null,
    });
  }

  orderRouting(orderId: string): Promise<OrderRouting | null> {
    const order = this.orders.get(orderId);
    return Promise.resolve(
      order ? { restaurantId: order.restaurantId, courierId: order.courierId } : null,
    );
  }

  restaurantOwner(restaurantId: string): Promise<string | null> {
    return Promise.resolve(this.restaurants.get(restaurantId)?.ownerId ?? null);
  }

  restaurantsOwnedBy(userId: string): Promise<string[]> {
    const owned = [...this.restaurants].filter(([, r]) => r.ownerId === userId).map(([id]) => id);
    return Promise.resolve(owned);
  }

  rememberUser(user: AuthUser): Promise<void> {
    this.remembered.push(user);
    return Promise.resolve();
  }

  findUser(id: string): Promise<UserRecord | null> {
    return Promise.resolve(this.users.get(id) ?? null);
  }

  findOrder(orderId: string): Promise<OrderSummary | null> {
    const order = this.orders.get(orderId);
    if (!order) return Promise.resolve(null);
    return Promise.resolve({
      orderId: order.orderId,
      customerId: order.customerId,
      restaurantId: order.restaurantId,
      restaurantName: order.restaurantName,
      items: order.items,
      total: order.total,
      currency: order.currency,
      deliveryAddress: order.deliveryAddress,
    });
  }

  restaurantName(restaurantId: string): Promise<string | null> {
    return Promise.resolve(this.restaurants.get(restaurantId)?.name ?? null);
  }
}
