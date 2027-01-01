import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import type { Database, Executor } from '../db/client.js';
import { restaurantOrders, type RestaurantOrderRow } from '../db/schema.js';
import { DATABASE } from '../common/tokens.js';
import { ACTIVE_STATUSES, HISTORY_STATUSES } from '../domain/board-rules.js';

export type NewBoardOrder = typeof restaurantOrders.$inferInsert;
export type BoardOrderChanges = Partial<
  Omit<NewBoardOrder, 'orderId' | 'restaurantId' | 'createdAt'>
>;
export type BoardScope = 'active' | 'history';

/** Reads and writes the restaurant order board. */
@Injectable()
export class BoardRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * One page of the board. Active orders come oldest first, the way a kitchen
   * works through them; history comes newest first.
   */
  async list(
    restaurantId: string,
    scope: BoardScope,
    page: number,
    pageSize: number,
  ): Promise<{ rows: RestaurantOrderRow[]; total: number }> {
    const statuses = scope === 'active' ? ACTIVE_STATUSES : HISTORY_STATUSES;
    const where = and(
      eq(restaurantOrders.restaurantId, restaurantId),
      inArray(restaurantOrders.status, [...statuses]),
    );
    const order =
      scope === 'active' ? asc(restaurantOrders.placedAt) : desc(restaurantOrders.placedAt);
    const [rows, [totals]] = await Promise.all([
      this.db
        .select()
        .from(restaurantOrders)
        .where(where)
        .orderBy(order, asc(restaurantOrders.orderId))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ total: count() }).from(restaurantOrders).where(where),
    ]);
    return { rows, total: totals?.total ?? 0 };
  }

  /**
   * Locks one order row for the rest of the transaction, so two clicks on "Accept"
   * (or a click racing a cancellation event) are handled one after the other.
   * Pass a restaurant id to only find that restaurant's orders.
   */
  async lock(
    tx: Executor,
    orderId: string,
    restaurantId?: string,
  ): Promise<RestaurantOrderRow | undefined> {
    const where = restaurantId
      ? and(eq(restaurantOrders.orderId, orderId), eq(restaurantOrders.restaurantId, restaurantId))
      : eq(restaurantOrders.orderId, orderId);
    const [row] = await tx.select().from(restaurantOrders).where(where).for('update');
    return row;
  }

  /** Adds an order; returns false when it is already on the board. */
  async insert(tx: Executor, values: NewBoardOrder): Promise<boolean> {
    const rows = await tx
      .insert(restaurantOrders)
      .values(values)
      .onConflictDoNothing()
      .returning({ orderId: restaurantOrders.orderId });
    return rows.length > 0;
  }

  async update(
    tx: Executor,
    orderId: string,
    changes: BoardOrderChanges,
  ): Promise<RestaurantOrderRow> {
    const [row] = await tx
      .update(restaurantOrders)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(restaurantOrders.orderId, orderId))
      .returning();
    if (!row) throw new Error(`order ${orderId} disappeared during update`);
    return row;
  }
}
