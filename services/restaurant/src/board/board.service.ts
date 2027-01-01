import { Inject, Injectable } from '@nestjs/common';
import { AppError, type AuthUser, type OutboxWriter } from '@dashly/node-kit';
import type { Clock } from '../common/clock.js';
import type { Page } from '../common/pagination.js';
import { CLOCK, DATABASE, OUTBOX_WRITER } from '../common/tokens.js';
import type { Database, Executor } from '../db/client.js';
import type { RestaurantOrderRow } from '../db/schema.js';
import { planAccept, planReady, planReject } from '../domain/board-rules.js';
import { boardActions } from '../metrics.js';
import { ownRestaurant } from '../restaurants/own-restaurant.js';
import { RestaurantRepository } from '../restaurants/restaurant.repository.js';
import { BoardRepository } from './board.repository.js';
import { toBoardOrder } from './board-view.js';
import type { BoardQuery, RestaurantOrderDto } from './dto/board.dto.js';

/**
 * The restaurant's order board. Each action changes the board row and writes its
 * event to the outbox in one transaction, so the order service hears about
 * exactly the changes that were saved.
 */
@Injectable()
export class BoardService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly restaurants: RestaurantRepository,
    private readonly board: BoardRepository,
    @Inject(OUTBOX_WRITER) private readonly outbox: OutboxWriter,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** One page of the caller's active or past orders, for the order board. */
  async list(user: AuthUser, query: BoardQuery): Promise<Page<RestaurantOrderDto>> {
    const restaurant = await ownRestaurant(this.restaurants, user.id);
    const { rows, total } = await this.board.list(
      restaurant.id,
      query.scope,
      query.page,
      query.pageSize,
    );
    return { items: rows.map(toBoardOrder), page: query.page, pageSize: query.pageSize, total };
  }

  /** Accepts a new order and starts preparing it; emits `restaurant.order_accepted`. */
  async accept(
    user: AuthUser,
    orderId: string,
    prepTimeMinutes: number,
    requestId?: string,
  ): Promise<RestaurantOrderDto> {
    const row = await this.act(user, orderId, async (tx, order, now) => {
      const updated = await this.board.update(
        tx,
        order.orderId,
        planAccept(order, prepTimeMinutes, now),
      );
      await this.outbox.enqueue(
        tx,
        'restaurant.order_accepted',
        {
          orderId: updated.orderId,
          restaurantId: updated.restaurantId,
          prepTimeMinutes,
          readyBy: (updated.readyBy ?? now).toISOString(),
        },
        { correlationId: updated.orderId, requestId },
      );
      return updated;
    });
    boardActions.inc({ action: 'accepted' });
    return toBoardOrder(row);
  }

  /** Declines a new order; emits `restaurant.order_rejected` and the order service refunds the customer. */
  async reject(
    user: AuthUser,
    orderId: string,
    reason: string,
    requestId?: string,
  ): Promise<RestaurantOrderDto> {
    const row = await this.act(user, orderId, async (tx, order, now) => {
      const plan = planReject(order, reason, now);
      const updated = await this.board.update(tx, order.orderId, {
        status: plan.status,
        cancellationReason: plan.cancellationReason,
      });
      await this.outbox.enqueue(
        tx,
        'restaurant.order_rejected',
        {
          orderId: updated.orderId,
          restaurantId: updated.restaurantId,
          reason: plan.cancellationReason,
        },
        { correlationId: updated.orderId, requestId },
      );
      return updated;
    });
    boardActions.inc({ action: 'rejected' });
    return toBoardOrder(row);
  }

  /** Marks the food as packed and waiting for the courier; emits `restaurant.order_ready`. */
  async ready(user: AuthUser, orderId: string, requestId?: string): Promise<RestaurantOrderDto> {
    const row = await this.act(user, orderId, async (tx, order, now) => {
      const updated = await this.board.update(tx, order.orderId, planReady(order, now));
      await this.outbox.enqueue(
        tx,
        'restaurant.order_ready',
        { orderId: updated.orderId, restaurantId: updated.restaurantId },
        { correlationId: updated.orderId, requestId },
      );
      return updated;
    });
    boardActions.inc({ action: 'ready' });
    return toBoardOrder(row);
  }

  /** Locks one of the caller's orders and runs an action on it in a transaction. */
  private act(
    user: AuthUser,
    orderId: string,
    action: (tx: Executor, order: RestaurantOrderRow, now: Date) => Promise<RestaurantOrderRow>,
  ): Promise<RestaurantOrderRow> {
    return this.db.transaction(async (tx) => {
      const restaurant = await ownRestaurant(this.restaurants, user.id, tx);
      const order = await this.board.lock(tx, orderId, restaurant.id);
      if (!order) throw AppError.notFound('Order');
      return action(tx, order, this.clock.now());
    });
  }
}
