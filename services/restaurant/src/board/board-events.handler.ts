import { Inject, Injectable } from '@nestjs/common';
import { handleOnce, type IncomingMessage, type Logger } from '@dashly/node-kit';
import { routingKey, type EventEnvelope, type EventMap, type EventType } from '@dashly/contracts';
import { DATABASE, LOGGER } from '../common/tokens.js';
import type { Database, Executor } from '../db/client.js';
import { onDelivered, onOrderCancelled, onPickedUp } from '../domain/board-rules.js';
import { BoardRepository } from './board.repository.js';

/** The queue this service consumes, and the name its inbox rows are stored under. */
export const EVENTS_QUEUE = 'restaurant.events';

/** Events that keep the order board up to date. */
export const CONSUMED_EVENTS = [
  'order.paid',
  'order.cancelled',
  'delivery.courier_assigned',
  'delivery.picked_up',
  'delivery.delivered',
] as const satisfies readonly EventType[];
export const CONSUMED_ROUTING_KEYS = CONSUMED_EVENTS.map((type) => routingKey(type));

/**
 * Thrown when an update arrives for an order the board has not seen yet. That only
 * happens when messages overtake each other after a retry, so retrying later (with
 * the consumer's backoff) lets the missing `order.paid` land first.
 */
export class OrderNotOnBoardYetError extends Error {
  constructor(orderId: string) {
    super(`order ${orderId} is not on the board yet`);
    this.name = 'OrderNotOnBoardYetError';
  }
}

/**
 * Applies order and delivery events to the board. Each message is handled at most
 * once: its id goes into the inbox in the same transaction as the board change.
 */
@Injectable()
export class BoardEventsHandler {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly board: BoardRepository,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** Entry point for the RabbitMQ consumer. */
  handle = async (message: IncomingMessage): Promise<void> => {
    const envelope = message.envelope;
    await handleOnce(this.db, EVENTS_QUEUE, message, async (tx) => {
      switch (envelope.type) {
        case 'order.paid':
          return this.onOrderPaid(tx, envelope as EventEnvelope<'order.paid'>);
        case 'order.cancelled':
          return this.onOrderCancelled(tx, (envelope as EventEnvelope<'order.cancelled'>).data);
        case 'delivery.courier_assigned':
          return this.onCourierAssigned(
            tx,
            (envelope as EventEnvelope<'delivery.courier_assigned'>).data,
          );
        case 'delivery.picked_up':
          return this.onPickedUp(tx, envelope as EventEnvelope<'delivery.picked_up'>);
        case 'delivery.delivered':
          return this.onDelivered(tx, (envelope as EventEnvelope<'delivery.delivered'>).data);
        default:
          this.logger.warn(
            { type: envelope.type },
            'ignoring an event this service does not handle',
          );
      }
    });
  };

  private async onOrderPaid(tx: Executor, envelope: EventEnvelope<'order.paid'>): Promise<void> {
    const data = envelope.data;
    await this.board.insert(tx, {
      orderId: data.orderId,
      restaurantId: data.restaurantId,
      status: 'new',
      customerName: data.customerName,
      items: data.items.map((item) => ({
        menuItemId: item.menuItemId,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        ...(item.notes ? { notes: item.notes } : {}),
      })),
      total: data.total,
      currency: data.currency,
      deliveryAddress: data.deliveryAddress,
      placedAt: new Date(data.placedAt),
      respondBy: new Date(data.respondBy),
    });
  }

  private async onOrderCancelled(tx: Executor, data: EventMap['order.cancelled']): Promise<void> {
    const order = await this.board.lock(tx, data.orderId);
    if (!order) {
      // Unpaid orders never reach the board. A paid one (refund needed) must have
      // an `order.paid` that is still on its way, so wait for it.
      if (data.refundRequired) throw new OrderNotOnBoardYetError(data.orderId);
      return;
    }
    const change = onOrderCancelled(order.status, data.reason);
    if (change) await this.board.update(tx, order.orderId, change);
  }

  private async onCourierAssigned(
    tx: Executor,
    data: EventMap['delivery.courier_assigned'],
  ): Promise<void> {
    const order = await this.board.lock(tx, data.orderId);
    if (!order) throw new OrderNotOnBoardYetError(data.orderId);
    await this.board.update(tx, order.orderId, {
      courierName: data.courierName,
      courierVehicle: data.vehicle,
    });
  }

  private async onPickedUp(
    tx: Executor,
    envelope: EventEnvelope<'delivery.picked_up'>,
  ): Promise<void> {
    const order = await this.board.lock(tx, envelope.data.orderId);
    if (!order) throw new OrderNotOnBoardYetError(envelope.data.orderId);
    const change = onPickedUp(order.status, new Date(envelope.occurredAt));
    if (change) await this.board.update(tx, order.orderId, change);
  }

  private async onDelivered(tx: Executor, data: EventMap['delivery.delivered']): Promise<void> {
    const order = await this.board.lock(tx, data.orderId);
    if (!order) throw new OrderNotOnBoardYetError(data.orderId);
    const change = onDelivered(order.status);
    if (change) await this.board.update(tx, order.orderId, change);
  }
}
