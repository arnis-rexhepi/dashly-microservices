import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Logger, OutboxWriter } from '@dashly/node-kit';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import { menuCategories, menuItems, restaurants } from '../db/schema.js';
import { refreshSearchDocument } from '../db/search-document.js';

const time = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/);

const seedRestaurant = z.object({
  id: z.uuid(),
  ownerId: z.uuid(),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  description: z.string().default(''),
  cuisines: z.array(z.string()),
  address: z.object({ line: z.string(), location: z.object({ lat: z.number(), lng: z.number() }) }),
  priceLevel: z.number().int().min(1).max(3),
  coverColor: z.string(),
  imageUrl: z.string().nullable().optional(),
  deliveryFee: z.number().int().min(0),
  minOrder: z.number().int().min(0),
  prepTimeMinutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
  ratingCount: z.number().int().min(0),
  openingHours: z.array(z.object({ day: z.number().int().min(0).max(6), open: time, close: time })),
  menu: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      items: z.array(
        z.object({
          id: z.uuid(),
          name: z.string(),
          description: z.string().default(''),
          price: z.number().int().min(0),
          tags: z.array(z.string()).default([]),
          imageUrl: z.string().nullable().optional(),
        }),
      ),
    }),
  ),
});

/** The part of the demo data file this service reads. Other keys (users, city) are ignored. */
export const seedFileSchema = z.object({ restaurants: z.array(seedRestaurant) });
export type SeedRestaurant = z.infer<typeof seedRestaurant>;

/** The copy of the demo restaurants that ships inside this service (and its Docker image). */
export const BUNDLED_SEED_FILE = fileURLToPath(
  new URL('../../seed/restaurants.json', import.meta.url),
);
/** The monorepo's demo data, present when running from a source checkout. */
export const REPO_SEED_FILE = fileURLToPath(
  new URL('../../../../seed/demo-data.json', import.meta.url),
);

/**
 * Where to read demo data from: SEED_FILE when set, else the repo's
 * seed/demo-data.json when running from source, else the bundled copy. The Docker
 * build only copies this service's folder, which is why a copy is bundled; a test
 * keeps it identical to the repo's file.
 */
export function resolveSeedFile(explicit?: string): string | undefined {
  if (explicit) return existsSync(explicit) ? explicit : undefined;
  return [REPO_SEED_FILE, BUNDLED_SEED_FILE].find((path) => existsSync(path));
}

/** Reads and checks a demo data file. */
export function readSeedFile(path: string): SeedRestaurant[] {
  return seedFileSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).restaurants;
}

/**
 * Inserts the demo restaurants that are not in the database yet, with their fixed
 * ids, so the owners' ids match the demo accounts in the auth service. Each one is
 * inserted with its menu and a `restaurant.created` event in one transaction, so
 * running this again (or on several replicas at once) never duplicates anything.
 */
export async function seedDemoRestaurants(
  db: Database,
  outbox: OutboxWriter,
  data: readonly SeedRestaurant[],
  logger: Logger,
): Promise<number> {
  const existing = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(
      inArray(
        restaurants.id,
        data.map((r) => r.id),
      ),
    );
  const known = new Set(existing.map((r) => r.id));
  let inserted = 0;

  for (const seed of data) {
    if (known.has(seed.id)) continue;
    const added = await db.transaction(async (tx) => {
      const rows = await tx
        .insert(restaurants)
        .values({
          id: seed.id,
          ownerId: seed.ownerId,
          slug: seed.slug,
          name: seed.name,
          description: seed.description,
          cuisines: seed.cuisines,
          addressLine: seed.address.line,
          lat: seed.address.location.lat,
          lng: seed.address.location.lng,
          priceLevel: seed.priceLevel,
          rating: seed.rating,
          ratingCount: seed.ratingCount,
          deliveryFee: seed.deliveryFee,
          minOrder: seed.minOrder,
          prepTimeMinutes: seed.prepTimeMinutes,
          coverColor: seed.coverColor,
          imageUrl: seed.imageUrl ?? null,
          openingHours: seed.openingHours,
        })
        .onConflictDoNothing()
        .returning({ id: restaurants.id });
      // Another replica seeded it a moment ago.
      if (rows.length === 0) return false;

      if (seed.menu.length > 0) {
        await tx.insert(menuCategories).values(
          seed.menu.map((category, position) => ({
            id: category.id,
            restaurantId: seed.id,
            name: category.name,
            position,
          })),
        );
        const dishes = seed.menu.flatMap((category) =>
          category.items.map((item, position) => ({
            id: item.id,
            restaurantId: seed.id,
            categoryId: category.id,
            name: item.name,
            description: item.description,
            price: item.price,
            tags: item.tags,
            imageUrl: item.imageUrl ?? null,
            position,
          })),
        );
        if (dishes.length > 0) await tx.insert(menuItems).values(dishes);
      }
      await refreshSearchDocument(tx, seed.id);
      await outbox.enqueue(
        tx,
        'restaurant.created',
        { restaurantId: seed.id, ownerId: seed.ownerId, name: seed.name, address: seed.address },
        { correlationId: seed.id },
      );
      return true;
    });
    if (added) inserted++;
  }

  logger.info({ inserted, alreadyPresent: data.length - inserted }, 'demo restaurants seeded');
  return inserted;
}
