import type {
  CancellationReason,
  DeliveryStatus,
  Order,
  OrderStatus,
  RestaurantOrderStatus,
  TimelineStep,
  Vehicle,
} from '@/lib/api/types';

/** Colour family of a status chip. */
export type Tone = 'neutral' | 'progress' | 'attention' | 'success' | 'danger';

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: Tone }> = {
  pending_payment: { label: 'Awaiting payment', tone: 'attention' },
  paid: { label: 'Waiting for the kitchen', tone: 'progress' },
  preparing: { label: 'Being prepared', tone: 'progress' },
  ready_for_pickup: { label: 'Ready for pickup', tone: 'progress' },
  picked_up: { label: 'On the way', tone: 'progress' },
  delivered: { label: 'Delivered', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};

export const RESTAURANT_ORDER_STATUS: Record<RestaurantOrderStatus, { label: string; tone: Tone }> =
  {
    new: { label: 'New', tone: 'attention' },
    preparing: { label: 'Preparing', tone: 'progress' },
    ready: { label: 'Ready', tone: 'progress' },
    picked_up: { label: 'On the way', tone: 'progress' },
    delivered: { label: 'Delivered', tone: 'success' },
    cancelled: { label: 'Cancelled', tone: 'danger' },
    rejected: { label: 'Rejected', tone: 'danger' },
  };

/** Plain-English explanation of why an order was cancelled. */
export const CANCELLATION_TEXT: Record<CancellationReason, string> = {
  payment_timeout: 'The payment was not completed within 15 minutes, so the order was released.',
  customer_cancelled: 'You cancelled this order.',
  restaurant_rejected: 'The restaurant could not take this order.',
  restaurant_timeout: 'The restaurant did not confirm the order in time.',
  no_courier_found: 'No courier was free nearby to bring this order.',
};

/** Short names for why an order was cancelled, for staff tables. */
export const CANCELLATION_LABEL: Record<CancellationReason, string> = {
  payment_timeout: 'Not paid in time',
  customer_cancelled: 'Customer cancelled',
  restaurant_rejected: 'Restaurant rejected',
  restaurant_timeout: 'Restaurant did not answer',
  no_courier_found: 'No courier found',
};

export const REFUND_LABEL: Record<Order['refundStatus'], string> = {
  none: '—',
  pending: 'Refund pending',
  refunded: 'Refunded',
};

export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  offered: 'Offered',
  assigned: 'On the way to the restaurant',
  picked_up: 'Picked up',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** A delivery status as words, falling back to a readable version of an unknown value. */
export function deliveryStatusLabel(status: string): string {
  return DELIVERY_STATUS_LABEL[status as DeliveryStatus] ?? status.replaceAll('_', ' ');
}

export const VEHICLE_LABEL: Record<Vehicle, string> = {
  bicycle: 'Bicycle',
  scooter: 'Scooter',
  car: 'Car',
};

/** The vehicles a courier can pick, for choosers. */
export const VEHICLE_OPTIONS = (Object.keys(VEHICLE_LABEL) as Vehicle[]).map((value) => ({
  value,
  label: VEHICLE_LABEL[value],
}));

/** Order statuses where a courier is, or is about to be, on the map. */
export const COURIER_VISIBLE_STATUSES: readonly OrderStatus[] = [
  'preparing',
  'ready_for_pickup',
  'picked_up',
];

/** A customer may cancel until the restaurant accepts the order. */
export function canCustomerCancel(status: OrderStatus): boolean {
  return status === 'pending_payment' || status === 'paid';
}

/** True while the order is still moving and live updates matter. */
export function isOrderActive(status: OrderStatus): boolean {
  return status !== 'delivered' && status !== 'cancelled';
}

const HAPPY_PATH: { step: TimelineStep; label: string; hint: string }[] = [
  { step: 'placed', label: 'Order placed', hint: 'We sent your order to the restaurant.' },
  { step: 'paid', label: 'Payment received', hint: 'Your card was charged.' },
  { step: 'accepted', label: 'Kitchen accepted', hint: 'The kitchen is preparing your food.' },
  {
    step: 'courier_assigned',
    label: 'Courier assigned',
    hint: 'A courier is heading to the restaurant.',
  },
  { step: 'ready', label: 'Ready for pickup', hint: 'Packed and waiting for the courier.' },
  { step: 'picked_up', label: 'On the way', hint: 'Your courier has the food.' },
  { step: 'delivered', label: 'Delivered', hint: 'Enjoy your meal.' },
];

export type StepState = 'done' | 'current' | 'upcoming' | 'failed';

export interface TimelineEntry {
  step: TimelineStep;
  label: string;
  hint: string;
  at: string | null;
  state: StepState;
}

/**
 * Turns the order's recorded steps into the list the tracking page shows.
 * Steps that have not happened yet are listed as upcoming, so people see what
 * is still ahead. A cancelled order shows only what happened, then why it stopped.
 */
export function buildTimeline(
  order: Pick<Order, 'status' | 'timeline' | 'cancellationReason' | 'refundStatus'>,
): TimelineEntry[] {
  const reached = new Map<TimelineStep, string>();
  for (const entry of order.timeline) {
    if (!reached.has(entry.step)) reached.set(entry.step, entry.at);
  }

  if (order.status === 'cancelled') {
    const entries: TimelineEntry[] = HAPPY_PATH.filter(({ step }) => reached.has(step)).map(
      (item) => ({ ...item, at: reached.get(item.step) ?? null, state: 'done' }),
    );
    entries.push({
      step: 'cancelled',
      label: 'Cancelled',
      hint: order.cancellationReason
        ? CANCELLATION_TEXT[order.cancellationReason]
        : 'This order was cancelled.',
      at: reached.get('cancelled') ?? null,
      state: 'failed',
    });
    if (order.refundStatus !== 'none' || reached.has('refunded')) {
      const refunded = order.refundStatus === 'refunded' || reached.has('refunded');
      entries.push({
        step: 'refunded',
        label: refunded ? 'Refunded' : 'Refund on its way',
        hint: refunded
          ? 'The full amount went back to your card. Banks can take a few days to show it.'
          : 'We started the refund. You do not need to do anything.',
        at: reached.get('refunded') ?? null,
        state: refunded ? 'done' : 'current',
      });
    }
    return entries;
  }

  let currentAssigned = false;
  return HAPPY_PATH.map((item) => {
    const at = reached.get(item.step) ?? null;
    if (at) return { ...item, at, state: 'done' as const };
    if (!currentAssigned) {
      currentAssigned = true;
      return { ...item, at: null, state: 'current' as const };
    }
    return { ...item, at: null, state: 'upcoming' as const };
  });
}
