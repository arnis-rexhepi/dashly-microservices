import type { EventEnvelope, EventMap } from '@dashly/contracts';
import { NotYetKnownError } from '../errors.js';
import type { OrderSummary, ProjectionRepository } from './repository.js';

/** Event types that change the projections. Everything else is ignored here. */
export const PROJECTED_EVENTS = [
  'user.registered',
  'restaurant.created',
  'order.created',
  'delivery.courier_assigned',
] as const;

/** Builds the order summary row from `order.created`. */
export function orderSummaryFrom(data: EventMap['order.created']): OrderSummary {
  return {
    orderId: data.orderId,
    customerId: data.customerId,
    restaurantId: data.restaurantId,
    restaurantName: data.restaurantName,
    items: data.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    })),
    total: data.total,
    currency: data.currency,
    deliveryAddress: data.deliveryAddress.line,
  };
}

/**
 * Applies one event to the local projections. Runs inside the inbox transaction,
 * so the change and the "already handled" mark are saved together.
 */
export async function project(repo: ProjectionRepository, envelope: EventEnvelope): Promise<void> {
  switch (envelope.type) {
    case 'user.registered': {
      const d = envelope.data as EventMap['user.registered'];
      await repo.upsertUser({ id: d.userId, email: d.email, name: d.name, role: d.role });
      return;
    }
    case 'restaurant.created': {
      const d = envelope.data as EventMap['restaurant.created'];
      await repo.upsertRestaurant({ id: d.restaurantId, ownerId: d.ownerId, name: d.name });
      return;
    }
    case 'order.created': {
      await repo.upsertOrder(orderSummaryFrom(envelope.data as EventMap['order.created']));
      return;
    }
    case 'delivery.courier_assigned': {
      const d = envelope.data as EventMap['delivery.courier_assigned'];
      // Messages can overtake each other; retrying lets `order.created` land first.
      if (!(await repo.assignCourier(d.orderId, d.courierId))) {
        throw new NotYetKnownError(`order ${d.orderId} is not known yet`);
      }
      return;
    }
    default:
      return;
  }
}
