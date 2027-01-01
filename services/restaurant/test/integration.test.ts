import { randomBytes, randomUUID } from 'node:crypto';
import { getValidator, type EventEnvelope } from '@dashly/contracts';
import { createLogger, OutboxWriter, type AuthUser } from '@dashly/node-kit';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BoardEventsHandler } from '../src/board/board-events.handler.js';
import { BoardRepository } from '../src/board/board.repository.js';
import { BoardService } from '../src/board/board.service.js';
import { CatalogRepository } from '../src/catalog/catalog.repository.js';
import { createDatabase, runMigrations, type Database } from '../src/db/client.js';
import { menuItems, outbox, restaurants } from '../src/db/schema.js';
import { refreshSearchDocument } from '../src/db/search-document.js';
import { MenuRepository } from '../src/restaurants/menu.repository.js';
import { RestaurantRepository } from '../src/restaurants/restaurant.repository.js';
import { BUNDLED_SEED_FILE, readSeedFile, seedDemoRestaurants } from '../src/seed/demo-seed.js';

/**
 * Runs against a real Postgres when TEST_DATABASE_URL points at a server where the
 * user may create databases (locally: the `postgres` superuser on port 5435).
 * A throwaway database is created for the run and dropped afterwards.
 */
const adminUrl = process.env.TEST_DATABASE_URL;
const logger = createLogger('restaurant', 'silent');

describe.skipIf(!adminUrl)('with Postgres', () => {
  const dbName = `restaurant_test_${randomBytes(4).toString('hex')}`;
  let pool: pg.Pool;
  let db: Database;
  const writer = new OutboxWriter('restaurant', getValidator());
  const seed = readSeedFile(BUNDLED_SEED_FILE);

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    ({ pool, db } = createDatabase(url.toString(), logger));
    await runMigrations(pool);
  });

  afterAll(async () => {
    await pool?.end();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it('seeds the demo restaurants once, each with a restaurant.created event', async () => {
    expect(await seedDemoRestaurants(db, writer, seed, logger)).toBe(15);
    expect(await seedDemoRestaurants(db, writer, seed, logger)).toBe(0);
    const events = await db
      .select()
      .from(outbox)
      .where(eq(outbox.routingKey, 'restaurant.created.v1'));
    expect(events).toHaveLength(15);
  });

  it('finds restaurants by name, dish, partial word, misspelling and without accents', async () => {
    const catalog = new CatalogRepository(db);
    const slugs = async (q: string) => (await catalog.search({ q })).map((hit) => hit.slug);
    expect(await slugs('qebapa')).toEqual(
      expect.arrayContaining(['qebaptore-te-sheshi', 'zgara-27']),
    );
    expect(await slugs('tave kosi')).toContain('oda-e-flise');
    expect(await slugs('piz')).toContain('forno-dardania');
    expect(await slugs('piza')).toContain('forno-dardania');
    expect(await slugs('sushi')).toEqual(['sushi-koji']);
    expect(await slugs('zzzzqqq')).toEqual([]);
    expect((await catalog.search({ cuisine: 'pizza' })).map((hit) => hit.slug)).toEqual([
      'forno-dardania',
    ]);
    const cuisines = await catalog.cuisines();
    expect(cuisines[0]).toEqual({ slug: 'albanian', count: 4 });
  });

  it('keeps search in step with menu changes', async () => {
    const catalog = new CatalogRepository(db);
    const [dish] = await db
      .select()
      .from(menuItems)
      .where(eq(menuItems.restaurantId, seed[0]!.id))
      .limit(1);
    await db.transaction(async (tx) => {
      await tx
        .update(menuItems)
        .set({ name: 'Krofna me çokollatë' })
        .where(eq(menuItems.id, dish!.id));
      await refreshSearchDocument(tx, seed[0]!.id);
    });
    expect((await catalog.search({ q: 'krofna' })).map((hit) => hit.slug)).toEqual([seed[0]!.slug]);
  });

  it('puts a paid order on the board, accepts it, and writes the event in the same transaction', async () => {
    const restaurant = seed[0]!;
    const owner: AuthUser = {
      id: restaurant.ownerId,
      email: 'owner@dashly.test',
      name: 'Owner',
      role: 'restaurant',
      expiresAt: new Date(Date.now() + 60_000),
    };
    const board = new BoardRepository(db);
    const handler = new BoardEventsHandler(db, board, logger);
    const orderId = randomUUID();
    const now = new Date();
    const paid: EventEnvelope<'order.paid'> = {
      id: randomUUID(),
      type: 'order.paid',
      version: 1,
      source: 'order',
      occurredAt: now.toISOString(),
      correlationId: orderId,
      data: {
        orderId,
        customerId: randomUUID(),
        customerName: 'Arta Krasniqi',
        restaurantId: restaurant.id,
        items: [
          {
            menuItemId: restaurant.menu[0]!.items[0]!.id,
            name: 'Qebapa, 10 pieces',
            quantity: 2,
            unitPrice: 400,
          },
        ],
        total: 950,
        currency: 'EUR',
        deliveryAddress: {
          line: 'Rr. Fehmi Agani 20, Prishtinë',
          location: { lat: 42.6571, lng: 21.1607 },
        },
        placedAt: now.toISOString(),
        respondBy: new Date(now.getTime() + 5 * 60_000).toISOString(),
      },
    };
    await handler.handle({ envelope: paid, attempt: 0 });
    await expect(handler.handle({ envelope: paid, attempt: 0 })).rejects.toThrow(
      'message already processed',
    );

    const service = new BoardService(db, new RestaurantRepository(db), board, writer, {
      now: () => new Date(),
    });
    const accepted = await service.accept(owner, orderId, 20, 'it-request-0001');
    expect(accepted.status).toBe('preparing');

    const [event] = await db
      .select()
      .from(outbox)
      .where(eq(outbox.routingKey, 'restaurant.order_accepted.v1'));
    expect(event?.payload).toMatchObject({
      type: 'restaurant.order_accepted',
      correlationId: orderId,
      data: { orderId, prepTimeMinutes: 20 },
    });
    expect(event?.headers).toMatchObject({ 'x-request-id': 'it-request-0001' });

    await expect(service.accept(owner, orderId, 20)).rejects.toMatchObject({
      statusCode: 409,
      code: 'invalid_order_state',
    });
    const events = await db
      .select()
      .from(outbox)
      .where(eq(outbox.routingKey, 'restaurant.order_accepted.v1'));
    expect(events).toHaveLength(1);
  });

  it('reads a restaurant and its menu in display order', async () => {
    const repo = new RestaurantRepository(db);
    const menus = new MenuRepository(db);
    const restaurant = await repo.findBySlug(seed[1]!.slug);
    const menu = await menus.findMenu(restaurant!.id);
    expect(menu.categories.map((c) => c.id)).toEqual(seed[1]!.menu.map((c) => c.id));
    const [row] = await db
      .select({ text: restaurants.searchText })
      .from(restaurants)
      .where(eq(restaurants.id, restaurant!.id));
    expect(row?.text).toContain(seed[1]!.slug.split('-')[0]);
  });
});
