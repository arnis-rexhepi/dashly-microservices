import { AppError } from '@dashly/node-kit';

/**
 * The restaurant's view of an order. It is a local copy (projection) built from
 * the order and delivery events plus the restaurant's own actions.
 */
export const BOARD_STATUSES = [
  'new',
  'preparing',
  'ready',
  'picked_up',
  'delivered',
  'cancelled',
  'rejected',
] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];

/**
 * Orders on the live board. Picked-up orders stay until they are delivered, so the
 * kitchen can still answer a customer who calls about one.
 */
export const ACTIVE_STATUSES: readonly BoardStatus[] = ['new', 'preparing', 'ready', 'picked_up'];
export const HISTORY_STATUSES: readonly BoardStatus[] = ['delivered', 'cancelled', 'rejected'];

/** Orders whose food has not left the kitchen, so a cancellation still applies. */
const IN_KITCHEN_STATUSES: readonly BoardStatus[] = ['new', 'preparing', 'ready'];

export const MIN_PREP_MINUTES = 5;
export const MAX_PREP_MINUTES = 90;

/** The fields the rules look at. */
export interface BoardOrderState {
  status: BoardStatus;
  respondBy: Date;
}

function invalidState(message: string): AppError {
  return AppError.conflict('invalid_order_state', message);
}

/** Accepting is only possible for a new order, before the time to answer runs out. */
export function planAccept(order: BoardOrderState, prepTimeMinutes: number, now: Date) {
  if (order.status !== 'new')
    throw invalidState(`This order is already ${order.status.replace('_', ' ')}.`);
  if (now.getTime() >= order.respondBy.getTime()) {
    throw invalidState('The time to answer this order has passed.');
  }
  if (
    !Number.isInteger(prepTimeMinutes) ||
    prepTimeMinutes < MIN_PREP_MINUTES ||
    prepTimeMinutes > MAX_PREP_MINUTES
  ) {
    throw AppError.validation({
      prepTimeMinutes: `must be between ${MIN_PREP_MINUTES} and ${MAX_PREP_MINUTES}`,
    });
  }
  return {
    status: 'preparing' as const,
    prepTimeMinutes,
    acceptedAt: now,
    readyBy: new Date(now.getTime() + prepTimeMinutes * 60_000),
  };
}

/** Rejecting is only possible while the order is new. */
export function planReject(order: BoardOrderState, reason: string, now: Date) {
  if (order.status !== 'new')
    throw invalidState(`This order is already ${order.status.replace('_', ' ')}.`);
  return { status: 'rejected' as const, cancellationReason: reason.trim(), rejectedAt: now };
}

/** An order can be marked ready once, while it is being prepared. */
export function planReady(order: BoardOrderState, now: Date) {
  if (order.status !== 'preparing') {
    throw invalidState(
      order.status === 'new'
        ? 'Accept the order before marking it ready.'
        : `This order is already ${order.status.replace('_', ' ')}.`,
    );
  }
  return { status: 'ready' as const, readyAt: now };
}

/** Words the dashboard shows for each cancellation reason the order service sends. */
const CANCELLATION_TEXT: Record<string, string> = {
  customer_cancelled: 'Cancelled by the customer',
  restaurant_rejected: 'Rejected by the restaurant',
  restaurant_timeout: 'Not answered in time',
  no_courier_found: 'No courier was available',
  payment_timeout: 'Payment was not completed',
};

/** A readable cancellation reason; unknown codes are shown as they are. */
export function cancellationText(reason: string): string {
  return CANCELLATION_TEXT[reason] ?? reason;
}

/**
 * What an `order.cancelled` event does to the board. Food that already left the
 * kitchen stays as it is, and an order the restaurant rejected keeps its own reason.
 * Returns null when nothing changes.
 */
export function onOrderCancelled(status: BoardStatus, reason: string) {
  if (!IN_KITCHEN_STATUSES.includes(status)) return null;
  return { status: 'cancelled' as const, cancellationReason: cancellationText(reason) };
}

/**
 * What a `delivery.delivered` event does to the board. A missed pick-up event does not
 * matter: the food reached the customer either way. Returns null when nothing changes.
 */
export function onDelivered(status: BoardStatus) {
  if (status !== 'preparing' && status !== 'ready' && status !== 'picked_up') return null;
  return { status: 'delivered' as const };
}

/** What a `delivery.picked_up` event does to the board; null when nothing changes. */
export function onPickedUp(status: BoardStatus, at: Date) {
  if (status !== 'preparing' && status !== 'ready') return null;
  return { status: 'picked_up' as const, pickedUpAt: at };
}
