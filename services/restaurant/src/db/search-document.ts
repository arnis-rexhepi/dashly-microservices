import { eq, sql } from 'drizzle-orm';
import { foldText } from '../domain/text.js';
import type { Executor } from './client.js';
import { menuItems, restaurants } from './schema.js';

/**
 * Rebuilds a restaurant's search data from its name, cuisines, description and dish
 * names. Call it in the same transaction as any change to those, so search never
 * shows an old menu.
 *
 * Text is folded in TypeScript (lower case, no accents, "đ" to "dj") rather than in
 * Postgres, so the indexed words and the search words go through the same function.
 * Weights rank a match on the name above one on a cuisine, a dish or the description.
 */
export async function refreshSearchDocument(tx: Executor, restaurantId: string): Promise<void> {
  const [restaurant] = await tx
    .select({
      name: restaurants.name,
      cuisines: restaurants.cuisines,
      description: restaurants.description,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId));
  if (!restaurant) return;

  const dishes = await tx
    .select({ name: menuItems.name })
    .from(menuItems)
    .where(eq(menuItems.restaurantId, restaurantId));

  const name = foldText(restaurant.name);
  const cuisines = foldText(restaurant.cuisines.join(' '));
  const dishNames = foldText(dishes.map((d) => d.name).join(' '));
  const description = foldText(restaurant.description);

  await tx
    .update(restaurants)
    .set({
      searchText: [name, cuisines, dishNames].filter(Boolean).join(' '),
      searchDocument: sql`
        setweight(to_tsvector('simple', ${name}), 'A') ||
        setweight(to_tsvector('simple', ${cuisines}), 'B') ||
        setweight(to_tsvector('simple', ${dishNames}), 'C') ||
        setweight(to_tsvector('simple', ${description}), 'D')`,
    })
    .where(eq(restaurants.id, restaurantId));
}
