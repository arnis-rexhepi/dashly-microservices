import { Inject, Injectable } from '@nestjs/common';
import { asc, count, eq, getTableColumns, like, or } from 'drizzle-orm';
import type { Database, Executor } from '../db/client.js';
import { restaurants } from '../db/schema.js';
import { DATABASE } from '../common/tokens.js';
import type { RestaurantRecord } from './restaurant-view.js';

type RecordColumns = Omit<
  ReturnType<typeof getTableColumns<typeof restaurants>>,
  'searchDocument' | 'searchText'
>;

/** Columns of a restaurant without its search data, which is large and only used inside SQL. */
export const restaurantColumns = Object.fromEntries(
  Object.entries(getTableColumns(restaurants)).filter(
    ([key]) => key !== 'searchDocument' && key !== 'searchText',
  ),
) as RecordColumns;

export type NewRestaurant = typeof restaurants.$inferInsert;
export type RestaurantChanges = Partial<Omit<NewRestaurant, 'id' | 'ownerId' | 'createdAt'>>;

/** Reads and writes restaurants. */
@Injectable()
export class RestaurantRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async findById(id: string, tx: Executor = this.db): Promise<RestaurantRecord | undefined> {
    const [row] = await tx
      .select(restaurantColumns)
      .from(restaurants)
      .where(eq(restaurants.id, id));
    return row;
  }

  async findByOwner(
    ownerId: string,
    tx: Executor = this.db,
  ): Promise<RestaurantRecord | undefined> {
    const [row] = await tx
      .select(restaurantColumns)
      .from(restaurants)
      .where(eq(restaurants.ownerId, ownerId));
    return row;
  }

  async findBySlug(slug: string, tx: Executor = this.db): Promise<RestaurantRecord | undefined> {
    const [row] = await tx
      .select(restaurantColumns)
      .from(restaurants)
      .where(eq(restaurants.slug, slug));
    return row;
  }

  /** Slugs already taken that start like this one, to pick a free variant. */
  async slugsLike(base: string, tx: Executor = this.db): Promise<string[]> {
    const rows = await tx
      .select({ slug: restaurants.slug })
      .from(restaurants)
      .where(or(eq(restaurants.slug, base), like(restaurants.slug, `${base}-%`)));
    return rows.map((r) => r.slug);
  }

  async insert(values: NewRestaurant, tx: Executor = this.db): Promise<RestaurantRecord> {
    const [row] = await tx.insert(restaurants).values(values).returning(restaurantColumns);
    if (!row) throw new Error('insert returned no row');
    return row;
  }

  async update(
    id: string,
    changes: RestaurantChanges,
    tx: Executor = this.db,
  ): Promise<RestaurantRecord> {
    const [row] = await tx
      .update(restaurants)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(restaurants.id, id))
      .returning(restaurantColumns);
    if (!row) throw new Error(`restaurant ${id} disappeared during update`);
    return row;
  }

  /** Every restaurant, by name, for the admin screen. */
  async list(page: number, pageSize: number): Promise<{ rows: RestaurantRecord[]; total: number }> {
    const [rows, [totals]] = await Promise.all([
      this.db
        .select(restaurantColumns)
        .from(restaurants)
        .orderBy(asc(restaurants.name), asc(restaurants.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ total: count() }).from(restaurants),
    ]);
    return { rows, total: totals?.total ?? 0 };
  }
}
