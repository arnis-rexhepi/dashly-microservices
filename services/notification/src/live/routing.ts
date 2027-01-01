import type { EventEnvelope, EventMap, EventType } from '@dashly/contracts';
import { ADMIN_TOPIC, courierTopic, orderTopic, restaurantTopic, userTopic } from './topics.js';

/** What the order projection knows, for events that do not carry these ids themselves. */
export interface OrderRouting {
  restaurantId: string;
  courierId: string | null;
}

/** The event as it is sent to browsers: the envelope without transport details. */
export interface LiveEvent {
  id: string;
  type: string;
  occurredAt: string;
  data: unknown;
}

/** Events whose topics depend on the order projection (restaurant or courier not in the payload). */
const NEEDS_ORDER_LOOKUP = new Set<EventType>([
  'delivery.courier_assigned',
  'delivery.picked_up',
  'delivery.delivered',
  'delivery.no_courier_found',
]);

/** Returns the order id to look up before routing, or null when the event is self-contained. */
export function orderIdToLookUp(envelope: EventEnvelope): string | null {
  if (!NEEDS_ORDER_LOOKUP.has(envelope.type)) return null;
  return (envelope.data as { orderId: string }).orderId;
}

/** Strips the envelope down to what clients see. */
export function toLiveEvent(envelope: EventEnvelope): LiveEvent {
  return {
    id: envelope.id,
    type: envelope.type,
    occurredAt: envelope.occurredAt,
    data: envelope.data,
  };
}

/**
 * Decides which topics an event is pushed to. Pure: the caller passes what the order
 * projection knows for the events listed in `orderIdToLookUp`. Every event also
 * goes to `admin`, the operations live feed. Duplicates are removed.
 */
export function topicsForEvent(
  envelope: EventEnvelope,
  order: OrderRouting | null = null,
): string[] {
  const topics = [...specificTopics(envelope, order), ADMIN_TOPIC];
  return [...new Set(topics)];
}

function specificTopics(envelope: EventEnvelope, order: OrderRouting | null): string[] {
  const restaurantOfOrder = order ? [restaurantTopic(order.restaurantId)] : [];

  switch (envelope.type) {
    case 'user.registered':
      return [];

    case 'restaurant.created': {
      // The owner's socket is not on the new restaurant's topic yet; tell them personally.
      const d = data(envelope, 'restaurant.created');
      return [userTopic(d.ownerId), restaurantTopic(d.restaurantId)];
    }

    case 'order.created': {
      // An unpaid order is not news for the restaurant yet; `order.paid` announces it there.
      const d = data(envelope, 'order.created');
      return [orderTopic(d.orderId), userTopic(d.customerId)];
    }

    case 'order.paid': {
      const d = data(envelope, 'order.paid');
      return [orderTopic(d.orderId), userTopic(d.customerId), restaurantTopic(d.restaurantId)];
    }

    case 'order.status_changed': {
      const d = data(envelope, 'order.status_changed');
      const courier = d.courierId ? [courierTopic(d.courierId)] : [];
      return [
        orderTopic(d.orderId),
        userTopic(d.customerId),
        restaurantTopic(d.restaurantId),
        ...courier,
      ];
    }

    case 'order.cancelled': {
      const d = data(envelope, 'order.cancelled');
      return [orderTopic(d.orderId), userTopic(d.customerId), restaurantTopic(d.restaurantId)];
    }

    case 'payment.succeeded':
    case 'payment.refunded': {
      const d = data(envelope, envelope.type);
      return [orderTopic(d.orderId), userTopic(d.customerId)];
    }

    case 'restaurant.order_accepted':
    case 'restaurant.order_rejected':
    case 'restaurant.order_ready': {
      const d = data(envelope, envelope.type);
      return [orderTopic(d.orderId), restaurantTopic(d.restaurantId)];
    }

    case 'delivery.courier_offered': {
      const d = data(envelope, 'delivery.courier_offered');
      return [courierTopic(d.courierId)];
    }

    case 'delivery.courier_assigned':
    case 'delivery.picked_up':
    case 'delivery.delivered': {
      const d = data(envelope, envelope.type);
      return [orderTopic(d.orderId), courierTopic(d.courierId), ...restaurantOfOrder];
    }

    case 'delivery.no_courier_found': {
      const d = data(envelope, 'delivery.no_courier_found');
      const courier = order?.courierId ? [courierTopic(order.courierId)] : [];
      return [orderTopic(d.orderId), ...restaurantOfOrder, ...courier];
    }

    case 'delivery.location_updated': {
      const d = data(envelope, 'delivery.location_updated');
      const orderTopics = d.orderId ? [orderTopic(d.orderId)] : [];
      return [...orderTopics, courierTopic(d.courierId)];
    }

    // Commands between services are only interesting on the admin feed.
    case 'payment.refund_requested':
    case 'delivery.assignment_requested':
      return [];
  }
}

/** Narrows the envelope's data to the shape of the given event type. */
function data<T extends EventType>(envelope: EventEnvelope, _type: T): EventMap[T] {
  return envelope.data as EventMap[T];
}
