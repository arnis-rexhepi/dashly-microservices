import type { LiveEvent } from '@/lib/api/types';
import { formatMoney } from '@/lib/format/money';
import { shortId } from '@/lib/utils';

type Data = Record<string, unknown>;

const str = (value: unknown) => (typeof value === 'string' ? value : '');
const order = (data: Data) => (str(data.orderId) ? `#${shortId(str(data.orderId))}` : '');
const money = (data: Data, key: string) =>
  typeof data[key] === 'number'
    ? formatMoney(data[key] as number, str(data.currency) || 'EUR')
    : '';

/** One plain-English line per event type for the operations feed. */
const SUMMARIES: Record<string, (data: Data) => string> = {
  'user.registered': (d) => `${str(d.name)} signed up as ${str(d.role)}`,
  'restaurant.created': (d) => `${str(d.name)} joined Dashly`,
  'order.created': (d) => `Order ${order(d)} at ${str(d.restaurantName)} · ${money(d, 'total')}`,
  'order.paid': (d) => `Order ${order(d)} paid by ${str(d.customerName)}`,
  'order.status_changed': (d) =>
    `Order ${order(d)}: ${str(d.previousStatus)} → ${str(d.status)}`.replaceAll('_', ' '),
  'order.cancelled': (d) => `Order ${order(d)} cancelled (${str(d.reason).replaceAll('_', ' ')})`,
  'payment.succeeded': (d) => `Payment for ${order(d)} succeeded · ${money(d, 'amount')}`,
  'payment.refund_requested': (d) => `Refund requested for ${order(d)}`,
  'payment.refunded': (d) => `Refunded ${money(d, 'amount')} for ${order(d)}`,
  'restaurant.order_accepted': (d) =>
    `Kitchen accepted ${order(d)}, ready in ${String(d.prepTimeMinutes ?? '?')} min`,
  'restaurant.order_rejected': (d) => `Kitchen rejected ${order(d)}: ${str(d.reason)}`,
  'restaurant.order_ready': (d) => `Order ${order(d)} is ready for pickup`,
  'delivery.assignment_requested': (d) => `Looking for a courier for ${order(d)}`,
  'delivery.courier_offered': (d) => `Offered ${order(d)} to a courier`,
  'delivery.courier_assigned': (d) => `${str(d.courierName)} took ${order(d)}`,
  'delivery.no_courier_found': (d) => `No courier found for ${order(d)}`,
  'delivery.picked_up': (d) => `Order ${order(d)} picked up`,
  'delivery.delivered': (d) => `Order ${order(d)} delivered`,
};

export function summarizeEvent(event: LiveEvent): string {
  const summary = SUMMARIES[event.type];
  return summary ? summary(event.data) : event.type;
}

/** Events that mean something went wrong, highlighted in the feed. */
export function isProblemEvent(type: string): boolean {
  return (
    type === 'order.cancelled' ||
    type === 'restaurant.order_rejected' ||
    type === 'delivery.no_courier_found' ||
    type === 'payment.refund_requested'
  );
}
