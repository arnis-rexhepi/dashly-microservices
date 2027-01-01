import type { EventEnvelope, EventMap } from '@dashly/contracts';
import { NotYetKnownError } from '../errors.js';
import type { OrderSummary, UserRecord } from '../projections/repository.js';
import {
  renderOrderConfirmed,
  renderOrderDelivered,
  renderRefundIssued,
  renderWelcome,
} from './templates/index.js';
import type { RenderedEmail, TemplateContext, TemplateName } from './types.js';

/** The lookups email planning needs from the projections. */
export interface EmailDirectory {
  findUser(id: string): Promise<UserRecord | null>;
  findOrder(orderId: string): Promise<OrderSummary | null>;
  restaurantName(restaurantId: string): Promise<string | null>;
}

/** An email decided for one event: which template, to whom, and its content. */
export interface PlannedEmail {
  template: TemplateName;
  to: string;
  content: RenderedEmail;
}

/** Event types that trigger an email. */
export const EMAIL_EVENTS = [
  'user.registered',
  'order.paid',
  'payment.refunded',
  'delivery.delivered',
] as const;

/**
 * Decides which email an event sends and renders it. Returns null for events
 * without an email. Throws NotYetKnownError when the recipient or the order has not
 * reached this service yet, so the message is retried a little later.
 */
export async function planEmail(
  envelope: EventEnvelope,
  directory: EmailDirectory,
  ctx: TemplateContext,
): Promise<PlannedEmail | null> {
  switch (envelope.type) {
    case 'user.registered': {
      const d = envelope.data as EventMap['user.registered'];
      return {
        template: 'welcome',
        to: d.email,
        content: renderWelcome({ name: d.name, role: d.role }, ctx),
      };
    }

    case 'order.paid': {
      const d = envelope.data as EventMap['order.paid'];
      const customer = await requireUser(directory, d.customerId);
      const order = await directory.findOrder(d.orderId);
      const restaurantName =
        order?.restaurantName ?? (await directory.restaurantName(d.restaurantId));
      if (!restaurantName)
        throw new NotYetKnownError(`restaurant of order ${d.orderId} is not known yet`);
      const content = renderOrderConfirmed(
        {
          orderId: d.orderId,
          customerName: d.customerName || customer.name,
          restaurantName,
          items: d.items,
          total: d.total,
          currency: d.currency,
          deliveryAddress: d.deliveryAddress.line,
        },
        ctx,
      );
      return { template: 'order_confirmed', to: customer.email, content };
    }

    case 'payment.refunded': {
      const d = envelope.data as EventMap['payment.refunded'];
      const customer = await requireUser(directory, d.customerId);
      // The refund email goes out even without the order summary: knowing the money
      // is coming back matters more than naming the restaurant.
      const order = await directory.findOrder(d.orderId);
      const content = renderRefundIssued(
        {
          orderId: d.orderId,
          customerName: customer.name,
          restaurantName: order?.restaurantName ?? null,
          amount: d.amount,
          currency: d.currency,
          reason: d.reason,
        },
        ctx,
      );
      return { template: 'refund_issued', to: customer.email, content };
    }

    case 'delivery.delivered': {
      const d = envelope.data as EventMap['delivery.delivered'];
      const order = await directory.findOrder(d.orderId);
      if (!order) throw new NotYetKnownError(`order ${d.orderId} is not known yet`);
      const customer = await requireUser(directory, order.customerId);
      const content = renderOrderDelivered(
        {
          orderId: d.orderId,
          customerName: customer.name,
          restaurantName: order.restaurantName,
          items: order.items,
          total: order.total,
          currency: order.currency,
          deliveredAt: d.deliveredAt,
        },
        ctx,
      );
      return { template: 'order_delivered', to: customer.email, content };
    }

    default:
      return null;
  }
}

async function requireUser(directory: EmailDirectory, userId: string): Promise<UserRecord> {
  const user = await directory.findUser(userId);
  if (!user) throw new NotYetKnownError(`email address of user ${userId} is not known yet`);
  return user;
}
