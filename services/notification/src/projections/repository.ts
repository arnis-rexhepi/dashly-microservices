import type { AuthUser } from '@dashly/node-kit';
import { eq, sql } from 'drizzle-orm';
import type { Executor } from '../db/client.js';
import { orderAccess, restaurants, users, type OrderLine } from '../db/schema.js';
import type { OrderFacts } from '../live/topics.js';
import type { OrderRouting } from '../live/routing.js';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: string;
}

/** The order summary kept for emails. */
export interface OrderSummary {
  orderId: string;
  customerId: string;
  restaurantId: string;
  restaurantName: string;
  items: OrderLine[];
  total: number;
  currency: string;
  deliveryAddress: string;
}

/** Answers the questions the live layer asks before letting a socket listen. */
export interface AccessDirectory {
  orderFacts(orderId: string): Promise<OrderFacts | null>;
  orderRouting(orderId: string): Promise<OrderRouting | null>;
  restaurantOwner(restaurantId: string): Promise<string | null>;
  restaurantsOwnedBy(userId: string): Promise<string[]>;
  /** Keeps a copy of a signed-in user, in case `user.registered` never reached us. */
  rememberUser(user: AuthUser): Promise<void>;
}

/** Reads and writes the local projections (users, restaurants, order access). */
export class ProjectionRepository implements AccessDirectory {
  constructor(private readonly db: Executor) {}

  /** Returns a repository bound to a transaction, for writes inside `handleOnce`. */
  static in(tx: Executor): ProjectionRepository {
    return new ProjectionRepository(tx);
  }

  async upsertUser(user: UserRecord): Promise<void> {
    await this.db
      .insert(users)
      .values(user)
      .onConflictDoUpdate({
        target: users.id,
        set: { email: user.email, name: user.name, role: user.role, updatedAt: sql`now()` },
      });
  }

  async rememberUser(user: AuthUser): Promise<void> {
    if (!user.email) return;
    // Never overwrite what an event told us; the token copy is only a fallback.
    await this.db
      .insert(users)
      .values({ id: user.id, email: user.email, name: user.name || user.email, role: user.role })
      .onConflictDoNothing();
  }

  async upsertRestaurant(row: { id: string; ownerId: string; name: string }): Promise<void> {
    await this.db
      .insert(restaurants)
      .values(row)
      .onConflictDoUpdate({
        target: restaurants.id,
        set: { ownerId: row.ownerId, name: row.name, updatedAt: sql`now()` },
      });
  }

  /** Saves a new order. A redelivered `order.created` refreshes the summary but keeps the courier. */
  async upsertOrder(order: OrderSummary): Promise<void> {
    await this.db
      .insert(orderAccess)
      .values(order)
      .onConflictDoUpdate({
        target: orderAccess.orderId,
        set: {
          customerId: order.customerId,
          restaurantId: order.restaurantId,
          restaurantName: order.restaurantName,
          items: order.items,
          total: order.total,
          currency: order.currency,
          deliveryAddress: order.deliveryAddress,
          updatedAt: sql`now()`,
        },
      });
  }

  /** Records the assigned courier. Returns false when the order is not known yet. */
  async assignCourier(orderId: string, courierId: string): Promise<boolean> {
    const updated = await this.db
      .update(orderAccess)
      .set({ courierId, updatedAt: sql`now()` })
      .where(eq(orderAccess.orderId, orderId))
      .returning({ orderId: orderAccess.orderId });
    return updated.length > 0;
  }

  async findUser(id: string): Promise<UserRecord | null> {
    const [row] = await this.db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role })
      .from(users)
      .where(eq(users.id, id));
    return row ?? null;
  }

  async findOrder(orderId: string): Promise<OrderSummary | null> {
    const [row] = await this.db
      .select({
        orderId: orderAccess.orderId,
        customerId: orderAccess.customerId,
        restaurantId: orderAccess.restaurantId,
        restaurantName: orderAccess.restaurantName,
        items: orderAccess.items,
        total: orderAccess.total,
        currency: orderAccess.currency,
        deliveryAddress: orderAccess.deliveryAddress,
      })
      .from(orderAccess)
      .where(eq(orderAccess.orderId, orderId));
    return row ?? null;
  }

  async orderFacts(orderId: string): Promise<OrderFacts | null> {
    const [row] = await this.db
      .select({
        customerId: orderAccess.customerId,
        restaurantId: orderAccess.restaurantId,
        courierId: orderAccess.courierId,
        restaurantOwnerId: restaurants.ownerId,
      })
      .from(orderAccess)
      .leftJoin(restaurants, eq(restaurants.id, orderAccess.restaurantId))
      .where(eq(orderAccess.orderId, orderId));
    return row ?? null;
  }

  async orderRouting(orderId: string): Promise<OrderRouting | null> {
    const [row] = await this.db
      .select({ restaurantId: orderAccess.restaurantId, courierId: orderAccess.courierId })
      .from(orderAccess)
      .where(eq(orderAccess.orderId, orderId));
    return row ?? null;
  }

  async restaurantName(restaurantId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ name: restaurants.name })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId));
    return row?.name ?? null;
  }

  async restaurantOwner(restaurantId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ ownerId: restaurants.ownerId })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId));
    return row?.ownerId ?? null;
  }

  async restaurantsOwnedBy(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.ownerId, userId));
    return rows.map((row) => row.id);
  }
}
