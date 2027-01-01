import { randomUUID } from 'node:crypto';
import { AppError, type AuthUser } from '@dashly/node-kit';
import type { FastifyRequest } from 'fastify';
import type { MenuCategoryRow, MenuItemRow, RestaurantOrderRow } from '../../src/db/schema.js';
import type { MediaStorage } from '../../src/media/media-storage.js';
import type { RestaurantRecord } from '../../src/restaurants/restaurant-view.js';

/** Fixed ids so tests read like a story. */
export const IDS = {
  ownerA: '0b7e9d1a-1111-4a1a-8a1a-000000000001',
  ownerB: '0b7e9d1a-1111-4a1a-8a1a-000000000002',
  ownerNone: '0b7e9d1a-1111-4a1a-8a1a-000000000003',
  customer: '0b7e9d1a-1111-4a1a-8a1a-000000000004',
  admin: '0b7e9d1a-1111-4a1a-8a1a-000000000005',
  restaurantA: '1c8f0e2b-2222-4b2b-9b2b-00000000000a',
  restaurantB: '1c8f0e2b-2222-4b2b-9b2b-00000000000b',
  categoryA: '2d9a1f3c-3333-4c3c-8c3c-00000000000a',
  categoryB: '2d9a1f3c-3333-4c3c-8c3c-00000000000b',
  itemA: '3e0b2a4d-4444-4d4d-9d4d-00000000000a',
  itemB: '3e0b2a4d-4444-4d4d-9d4d-00000000000b',
  orderNew: '4f1c3b5e-5555-4e5e-8e5e-000000000001',
  orderPreparing: '4f1c3b5e-5555-4e5e-8e5e-000000000002',
  orderLate: '4f1c3b5e-5555-4e5e-8e5e-000000000003',
  orderOfB: '4f1c3b5e-5555-4e5e-8e5e-000000000004',
} as const;

/** Monday 2026-12-21, 12:00 in Prishtina. */
export const NOW = new Date('2026-12-21T11:00:00.000Z');

// Test tokens stay valid for an hour, far longer than any test runs.
const expiresAt = new Date(Date.now() + 60 * 60_000);

const USERS: Record<string, AuthUser> = {
  'owner-a': {
    id: IDS.ownerA,
    email: 'a@dashly.test',
    name: 'Owner A',
    role: 'restaurant',
    expiresAt,
  },
  'owner-b': {
    id: IDS.ownerB,
    email: 'b@dashly.test',
    name: 'Owner B',
    role: 'restaurant',
    expiresAt,
  },
  'owner-none': {
    id: IDS.ownerNone,
    email: 'new@dashly.test',
    name: 'New Partner',
    role: 'restaurant',
    expiresAt,
  },
  customer: { id: IDS.customer, email: 'c@dashly.test', name: 'Arta', role: 'customer', expiresAt },
  admin: { id: IDS.admin, email: 'admin@dashly.test', name: 'Admin', role: 'admin', expiresAt },
};

/** Accepts `Bearer <name>` for the users above, like a JWKS check would for real tokens. */
export const fakeVerifier = {
  fromRequest(request: FastifyRequest): Promise<AuthUser> {
    const header = request.headers.authorization;
    const user = header?.startsWith('Bearer ') ? USERS[header.slice(7)] : undefined;
    return user ? Promise.resolve(user) : Promise.reject(AppError.unauthorized());
  },
};

function restaurant(id: string, ownerId: string, slug: string, name: string): RestaurantRecord {
  return {
    id,
    ownerId,
    slug,
    name,
    description: 'Test restaurant',
    cuisines: ['albanian'],
    addressLine: 'Rr. Garibaldi 8, Prishtinë',
    lat: 42.6608,
    lng: 21.1641,
    priceLevel: 2,
    rating: 4.6,
    ratingCount: 120,
    deliveryFee: 150,
    minOrder: 800,
    currency: 'EUR',
    prepTimeMinutes: 25,
    coverColor: '#7A2E1E',
    imageUrl: null,
    isAcceptingOrders: true,
    openingHours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: '10:00', close: '22:00' })),
    createdAt: NOW,
    updatedAt: NOW,
  };
}

/** In-memory stand-in for RestaurantRepository. */
export class FakeRestaurants {
  rows = new Map<string, RestaurantRecord>([
    [IDS.restaurantA, restaurant(IDS.restaurantA, IDS.ownerA, 'qebaptore-a', 'Qebaptore A')],
    [IDS.restaurantB, restaurant(IDS.restaurantB, IDS.ownerB, 'bistro-b', 'Bistro B')],
  ]);

  findById(id: string) {
    return Promise.resolve(this.rows.get(id));
  }
  findByOwner(ownerId: string) {
    return Promise.resolve([...this.rows.values()].find((r) => r.ownerId === ownerId));
  }
  findBySlug(slug: string) {
    return Promise.resolve([...this.rows.values()].find((r) => r.slug === slug));
  }
  slugsLike(base: string) {
    return Promise.resolve(
      [...this.rows.values()]
        .map((r) => r.slug)
        .filter((s) => s === base || s.startsWith(`${base}-`)),
    );
  }
  insert(values: Partial<RestaurantRecord> & { ownerId: string; slug: string; name: string }) {
    const row = {
      ...restaurant(randomUUID(), values.ownerId, values.slug, values.name),
      ...values,
    };
    this.rows.set(row.id, row);
    return Promise.resolve(row);
  }
  update(id: string, changes: Partial<RestaurantRecord>) {
    const row = { ...this.rows.get(id)!, ...changes, updatedAt: NOW };
    this.rows.set(id, row);
    return Promise.resolve(row);
  }
  list(page: number, pageSize: number) {
    const rows = [...this.rows.values()];
    return Promise.resolve({
      rows: rows.slice((page - 1) * pageSize, page * pageSize),
      total: rows.length,
    });
  }
}

function category(id: string, restaurantId: string): MenuCategoryRow {
  return { id, restaurantId, name: 'Mains', position: 0, createdAt: NOW, updatedAt: NOW };
}

function item(id: string, restaurantId: string, categoryId: string): MenuItemRow {
  return {
    id,
    restaurantId,
    categoryId,
    name: 'Qebapa, 10 pieces',
    description: '',
    price: 400,
    imageUrl: null,
    available: true,
    tags: [],
    position: 0,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

/** In-memory stand-in for MenuRepository; lookups filter by restaurant like the SQL does. */
export class FakeMenus {
  categories: MenuCategoryRow[] = [
    category(IDS.categoryA, IDS.restaurantA),
    category(IDS.categoryB, IDS.restaurantB),
  ];
  items: MenuItemRow[] = [
    item(IDS.itemA, IDS.restaurantA, IDS.categoryA),
    item(IDS.itemB, IDS.restaurantB, IDS.categoryB),
  ];

  findMenu(restaurantId: string) {
    return Promise.resolve({
      categories: this.categories.filter((c) => c.restaurantId === restaurantId),
      items: this.items.filter((i) => i.restaurantId === restaurantId),
    });
  }
  findCategory(restaurantId: string, id: string) {
    return Promise.resolve(
      this.categories.find((c) => c.id === id && c.restaurantId === restaurantId),
    );
  }
  findItem(restaurantId: string, id: string) {
    return Promise.resolve(this.items.find((i) => i.id === id && i.restaurantId === restaurantId));
  }
  findItemsByIds(ids: readonly string[]) {
    return Promise.resolve(this.items.filter((i) => ids.includes(i.id)));
  }
  nextCategoryPosition() {
    return Promise.resolve(this.categories.length);
  }
  nextItemPosition() {
    return Promise.resolve(this.items.length);
  }
  countItemsInCategory(categoryId: string) {
    return Promise.resolve(this.items.filter((i) => i.categoryId === categoryId).length);
  }
  insertCategory(values: Partial<MenuCategoryRow> & { restaurantId: string }) {
    const row = { ...category(randomUUID(), values.restaurantId), ...values };
    this.categories.push(row);
    return Promise.resolve(row);
  }
  updateCategory(id: string, changes: Partial<MenuCategoryRow>) {
    const row = Object.assign(
      this.categories.find((c) => c.id === id)!,
      changes,
    );
    return Promise.resolve(row);
  }
  deleteCategory(id: string) {
    this.categories = this.categories.filter((c) => c.id !== id);
    return Promise.resolve();
  }
  insertItems(values: (Partial<MenuItemRow> & { restaurantId: string; categoryId: string })[]) {
    const rows = values.map((v) => ({ ...item(randomUUID(), v.restaurantId, v.categoryId), ...v }));
    this.items.push(...rows);
    return Promise.resolve(rows);
  }
  updateItem(id: string, changes: Partial<MenuItemRow>) {
    return Promise.resolve(
      Object.assign(
        this.items.find((i) => i.id === id)!,
        changes,
      ),
    );
  }
  deleteItem(id: string) {
    this.items = this.items.filter((i) => i.id !== id);
    return Promise.resolve();
  }
  touchRestaurant() {
    return Promise.resolve();
  }
}

function boardOrder(
  orderId: string,
  restaurantId: string,
  fields: Partial<RestaurantOrderRow> = {},
): RestaurantOrderRow {
  return {
    orderId,
    restaurantId,
    status: 'new',
    customerName: 'Arta Krasniqi',
    items: [{ menuItemId: IDS.itemA, name: 'Qebapa, 10 pieces', quantity: 2, unitPrice: 400 }],
    total: 950,
    currency: 'EUR',
    deliveryAddress: {
      line: 'Rr. Fehmi Agani 20, Prishtinë',
      location: { lat: 42.6571, lng: 21.1607 },
    },
    placedAt: new Date(NOW.getTime() - 60_000),
    respondBy: new Date(NOW.getTime() + 4 * 60_000),
    prepTimeMinutes: null,
    acceptedAt: null,
    readyBy: null,
    readyAt: null,
    pickedUpAt: null,
    courierName: null,
    courierVehicle: null,
    cancellationReason: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...fields,
  };
}

/** In-memory stand-in for BoardRepository. */
export class FakeBoard {
  rows = new Map<string, RestaurantOrderRow>([
    [IDS.orderNew, boardOrder(IDS.orderNew, IDS.restaurantA)],
    [IDS.orderPreparing, boardOrder(IDS.orderPreparing, IDS.restaurantA, { status: 'preparing' })],
    [
      IDS.orderLate,
      boardOrder(IDS.orderLate, IDS.restaurantA, { respondBy: new Date(NOW.getTime() - 1000) }),
    ],
    [IDS.orderOfB, boardOrder(IDS.orderOfB, IDS.restaurantB)],
  ]);

  list(restaurantId: string, scope: 'active' | 'history', page: number, pageSize: number) {
    const active = ['new', 'preparing', 'ready'];
    const rows = [...this.rows.values()].filter(
      (r) => r.restaurantId === restaurantId && active.includes(r.status) === (scope === 'active'),
    );
    return Promise.resolve({
      rows: rows.slice((page - 1) * pageSize, page * pageSize),
      total: rows.length,
    });
  }
  lock(_tx: unknown, orderId: string, restaurantId?: string) {
    const row = this.rows.get(orderId);
    return Promise.resolve(
      row && (!restaurantId || row.restaurantId === restaurantId) ? row : undefined,
    );
  }
  insert(_tx: unknown, values: RestaurantOrderRow) {
    if (this.rows.has(values.orderId)) return Promise.resolve(false);
    this.rows.set(values.orderId, boardOrder(values.orderId, values.restaurantId, values));
    return Promise.resolve(true);
  }
  update(_tx: unknown, orderId: string, changes: Partial<RestaurantOrderRow>) {
    const row = { ...this.rows.get(orderId)!, ...changes };
    this.rows.set(orderId, row);
    return Promise.resolve(row);
  }
}

/** In-memory stand-in for the photo folder. */
export class FakeMediaStorage implements MediaStorage {
  files = new Map<string, Buffer>();
  /** Set to make every delete fail, like a disk error would. */
  failDeletes = false;

  save(key: string, bytes: Buffer) {
    this.files.set(key, bytes);
    return Promise.resolve();
  }
  read(key: string) {
    return Promise.resolve(this.files.get(key) ?? null);
  }
  delete(key: string) {
    if (this.failDeletes) return Promise.reject(new Error('disk is read-only'));
    this.files.delete(key);
    return Promise.resolve();
  }
}

/**
 * A database whose transactions only record outbox and inbox inserts. Repositories
 * are faked separately, so this is all the services touch directly.
 */
export class FakeDatabase {
  outboxRows: { routingKey: string; payload: unknown }[] = [];
  processed = new Set<string>();

  readonly tx = {
    insert: (table: unknown) => ({
      values: (row: Record<string, unknown>) => {
        const isInbox = 'consumer' in row;
        if (!isInbox) this.outboxRows.push(row as { routingKey: string; payload: unknown });
        const promise = Promise.resolve([] as unknown[]) as unknown as Promise<unknown[]> & {
          onConflictDoNothing: () => { returning: () => Promise<unknown[]> };
        };
        promise.onConflictDoNothing = () => ({
          returning: () => {
            const key = `${String(row.consumer)}:${String(row.messageId)}`;
            if (this.processed.has(key)) return Promise.resolve([]);
            this.processed.add(key);
            return Promise.resolve([row]);
          },
        });
        void table;
        return promise;
      },
    }),
  };

  transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
    return fn(this.tx);
  }
}
