import type * as E from './generated/events.js';

/**
 * Every message name on the bus mapped to the shape of its `data`.
 * Adding an event here (and a schema in schemas/events) is how a new message is introduced.
 */
export interface EventMap {
  'user.registered': E.UserRegisteredV1;
  'restaurant.created': E.RestaurantCreatedV1;
  'order.created': E.OrderCreatedV1;
  'order.paid': E.OrderPaidV1;
  'order.status_changed': E.OrderStatusChangedV1;
  'order.cancelled': E.OrderCancelledV1;
  'payment.refund_requested': E.PaymentRefundRequestedV1;
  'delivery.assignment_requested': E.DeliveryAssignmentRequestedV1;
  'payment.succeeded': E.PaymentSucceededV1;
  'payment.refunded': E.PaymentRefundedV1;
  'restaurant.order_accepted': E.RestaurantOrderAcceptedV1;
  'restaurant.order_rejected': E.RestaurantOrderRejectedV1;
  'restaurant.order_ready': E.RestaurantOrderReadyV1;
  'delivery.courier_offered': E.DeliveryCourierOfferedV1;
  'delivery.courier_assigned': E.DeliveryCourierAssignedV1;
  'delivery.no_courier_found': E.DeliveryNoCourierFoundV1;
  'delivery.picked_up': E.DeliveryPickedUpV1;
  'delivery.delivered': E.DeliveryDeliveredV1;
  'delivery.location_updated': E.DeliveryLocationUpdatedV1;
}

export type EventType = keyof EventMap;

/** All message names, handy for binding queues and for tests. */
export const EVENT_TYPES = [
  'user.registered',
  'restaurant.created',
  'order.created',
  'order.paid',
  'order.status_changed',
  'order.cancelled',
  'payment.refund_requested',
  'delivery.assignment_requested',
  'payment.succeeded',
  'payment.refunded',
  'restaurant.order_accepted',
  'restaurant.order_rejected',
  'restaurant.order_ready',
  'delivery.courier_offered',
  'delivery.courier_assigned',
  'delivery.no_courier_found',
  'delivery.picked_up',
  'delivery.delivered',
  'delivery.location_updated',
] as const satisfies readonly EventType[];

/** The wrapper every message travels in. */
export interface EventEnvelope<T extends EventType = EventType> {
  id: string;
  type: T;
  version: number;
  source: string;
  occurredAt: string;
  correlationId?: string;
  data: EventMap[T];
}

/** Current schema version for each message. A breaking change adds a new version. */
export const CURRENT_VERSION = 1;

/** Routing key used on the topic exchange, for example `order.created.v1`. */
export function routingKey(type: EventType, version: number = CURRENT_VERSION): string {
  return `${type}.v${version}`;
}

/** Splits a routing key back into its message name and version. */
export function parseRoutingKey(key: string): { type: string; version: number } | null {
  const match = /^(.+)\.v(\d+)$/.exec(key);
  if (!match?.[1] || !match[2]) return null;
  return { type: match[1], version: Number(match[2]) };
}
