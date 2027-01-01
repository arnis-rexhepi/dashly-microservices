import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, max } from 'drizzle-orm';
import type { Database, Executor } from '../db/client.js';
import {
  menuCategories,
  menuItems,
  restaurants,
  type MenuCategoryRow,
  type MenuItemRow,
} from '../db/schema.js';
import { DATABASE } from '../common/tokens.js';

export type NewMenuCategory = typeof menuCategories.$inferInsert;
export type NewMenuItem = typeof menuItems.$inferInsert;
export type MenuItemChanges = Partial<Omit<NewMenuItem, 'id' | 'restaurantId' | 'createdAt'>>;

/**
 * Reads and writes menus. Every lookup by id also filters by restaurant, so one
 * partner can never reach another partner's categories or dishes.
 */
@Injectable()
export class MenuRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The whole menu of a restaurant, in display order. */
  async findMenu(
    restaurantId: string,
    tx: Executor = this.db,
  ): Promise<{ categories: MenuCategoryRow[]; items: MenuItemRow[] }> {
    const [categories, items] = await Promise.all([
      tx
        .select()
        .from(menuCategories)
        .where(eq(menuCategories.restaurantId, restaurantId))
        .orderBy(asc(menuCategories.position), asc(menuCategories.createdAt)),
      tx
        .select()
        .from(menuItems)
        .where(eq(menuItems.restaurantId, restaurantId))
        .orderBy(asc(menuItems.position), asc(menuItems.createdAt)),
    ]);
    return { categories, items };
  }

  async findCategory(
    restaurantId: string,
    id: string,
    tx: Executor = this.db,
  ): Promise<MenuCategoryRow | undefined> {
    const [row] = await tx
      .select()
      .from(menuCategories)
      .where(and(eq(menuCategories.id, id), eq(menuCategories.restaurantId, restaurantId)));
    return row;
  }

  async findItem(
    restaurantId: string,
    id: string,
    tx: Executor = this.db,
  ): Promise<MenuItemRow | undefined> {
    const [row] = await tx
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.id, id), eq(menuItems.restaurantId, restaurantId)));
    return row;
  }

  /** Dishes with these ids, whichever restaurant they belong to; the caller checks ownership. */
  async findItemsByIds(ids: readonly string[], tx: Executor = this.db): Promise<MenuItemRow[]> {
    if (ids.length === 0) return [];
    return tx
      .select()
      .from(menuItems)
      .where(inArray(menuItems.id, [...ids]));
  }

  /** The next free position at the end of the restaurant's categories. */
  async nextCategoryPosition(restaurantId: string, tx: Executor = this.db): Promise<number> {
    const [row] = await tx
      .select({ last: max(menuCategories.position) })
      .from(menuCategories)
      .where(eq(menuCategories.restaurantId, restaurantId));
    return (row?.last ?? -1) + 1;
  }

  /** The next free position at the end of a category. */
  async nextItemPosition(categoryId: string, tx: Executor = this.db): Promise<number> {
    const [row] = await tx
      .select({ last: max(menuItems.position) })
      .from(menuItems)
      .where(eq(menuItems.categoryId, categoryId));
    return (row?.last ?? -1) + 1;
  }

  async countItemsInCategory(categoryId: string, tx: Executor = this.db): Promise<number> {
    const [row] = await tx
      .select({ total: count() })
      .from(menuItems)
      .where(eq(menuItems.categoryId, categoryId));
    return row?.total ?? 0;
  }

  async insertCategory(values: NewMenuCategory, tx: Executor = this.db): Promise<MenuCategoryRow> {
    const [row] = await tx.insert(menuCategories).values(values).returning();
    if (!row) throw new Error('insert returned no row');
    return row;
  }

  async updateCategory(
    id: string,
    changes: Partial<Pick<NewMenuCategory, 'name' | 'position'>>,
    tx: Executor = this.db,
  ): Promise<MenuCategoryRow> {
    const [row] = await tx
      .update(menuCategories)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(menuCategories.id, id))
      .returning();
    if (!row) throw new Error(`category ${id} disappeared during update`);
    return row;
  }

  async deleteCategory(id: string, tx: Executor = this.db): Promise<void> {
    await tx.delete(menuCategories).where(eq(menuCategories.id, id));
  }

  async insertItems(values: NewMenuItem[], tx: Executor = this.db): Promise<MenuItemRow[]> {
    if (values.length === 0) return [];
    return tx.insert(menuItems).values(values).returning();
  }

  async updateItem(
    id: string,
    changes: MenuItemChanges,
    tx: Executor = this.db,
  ): Promise<MenuItemRow> {
    const [row] = await tx
      .update(menuItems)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(menuItems.id, id))
      .returning();
    if (!row) throw new Error(`menu item ${id} disappeared during update`);
    return row;
  }

  async deleteItem(id: string, tx: Executor = this.db): Promise<void> {
    await tx.delete(menuItems).where(eq(menuItems.id, id));
  }

  /** Marks the restaurant as changed, so its `updatedAt` reflects menu edits too. */
  async touchRestaurant(restaurantId: string, tx: Executor = this.db): Promise<void> {
    await tx
      .update(restaurants)
      .set({ updatedAt: new Date() })
      .where(eq(restaurants.id, restaurantId));
  }
}
