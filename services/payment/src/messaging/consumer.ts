import { routingKey, type EventType } from '@dashly/contracts';
import {
  PermanentError,
  type ConsumerSpec,
  type IncomingMessage,
  type MessageHandler,
} from '@dashly/node-kit';
import type { PaymentService } from '../payments/service.js';

/** The durable queue this service reads, as named in docs/architecture.md. */
export const QUEUE = 'payment.events';

/** Messages the payment service reacts to. */
export const CONSUMED_EVENTS = [
  'order.created',
  'order.cancelled',
  'payment.refund_requested',
] as const satisfies readonly EventType[];

type Handlers = Pick<PaymentService, 'onOrderCreated' | 'onOrderCancelled' | 'onRefundRequested'>;

/** Sends each message to the matching use case. */
export function createMessageHandler(service: Handlers): MessageHandler {
  return async (message: IncomingMessage) => {
    switch (message.envelope.type) {
      case 'order.created':
        return service.onOrderCreated(message);
      case 'order.cancelled':
        return service.onOrderCancelled(message);
      case 'payment.refund_requested':
        return service.onRefundRequested(message);
      default:
        // Only reachable if someone binds an extra key to our queue by hand.
        throw new PermanentError(`payment service does not handle ${message.envelope.type}`);
    }
  };
}

/** The queue, its bindings and handler, ready for RabbitClient.addConsumer. */
export function paymentConsumer(service: Handlers): ConsumerSpec {
  return {
    queue: QUEUE,
    bindings: CONSUMED_EVENTS.map((type) => routingKey(type)),
    handler: createMessageHandler(service),
  };
}
