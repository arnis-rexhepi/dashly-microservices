import { describe, expect, it } from 'vitest';
import {
  ACTIVE_STATUSES,
  BOARD_STATUSES,
  HISTORY_STATUSES,
  onDelivered,
  onOrderCancelled,
  onPickedUp,
  planAccept,
  planReady,
  planReject,
  type BoardOrderState,
  type BoardStatus,
} from '../src/domain/board-rules.js';

const now = new Date('2026-12-21T12:00:00Z');
const order = (
  status: BoardStatus,
  respondBy = new Date('2026-12-21T12:05:00Z'),
): BoardOrderState => ({ status, respondBy });

describe('planAccept', () => {
  it('moves a new order to preparing with a ready time', () => {
    expect(planAccept(order('new'), 20, now)).toEqual({
      status: 'preparing',
      prepTimeMinutes: 20,
      acceptedAt: now,
      readyBy: new Date('2026-12-21T12:20:00Z'),
    });
  });

  it('refuses once the time to answer has passed', () => {
    expect(() => planAccept(order('new', now), 20, now)).toThrow(
      expect.objectContaining({ statusCode: 409, code: 'invalid_order_state' }),
    );
  });

  it.each(['preparing', 'ready', 'cancelled', 'rejected'] as const)(
    'refuses an order that is %s',
    (status) => {
      expect(() => planAccept(order(status), 20, now)).toThrow(
        expect.objectContaining({ code: 'invalid_order_state' }),
      );
    },
  );

  it.each([4, 91, 12.5])('refuses a preparation time of %s minutes', (minutes) => {
    expect(() => planAccept(order('new'), minutes, now)).toThrow(
      expect.objectContaining({ statusCode: 422 }),
    );
  });
});

describe('planReject', () => {
  it('rejects a new order with the trimmed reason', () => {
    expect(planReject(order('new'), '  Out of meat  ', now)).toMatchObject({
      status: 'rejected',
      cancellationReason: 'Out of meat',
    });
  });

  it('refuses after the order was accepted', () => {
    expect(() => planReject(order('preparing'), 'Too late', now)).toThrow(
      expect.objectContaining({ code: 'invalid_order_state' }),
    );
  });
});

describe('planReady', () => {
  it('marks a preparing order ready', () => {
    expect(planReady(order('preparing'), now)).toEqual({ status: 'ready', readyAt: now });
  });

  it.each(['new', 'ready', 'picked_up', 'cancelled'] as const)(
    'refuses an order that is %s',
    (status) => {
      expect(() => planReady(order(status), now)).toThrow(
        expect.objectContaining({ statusCode: 409, code: 'invalid_order_state' }),
      );
    },
  );
});

describe('events applied to the board', () => {
  it('cancels orders the kitchen still has', () => {
    expect(onOrderCancelled('new', 'restaurant_timeout')).toEqual({
      status: 'cancelled',
      cancellationReason: 'Not answered in time',
    });
    expect(onOrderCancelled('preparing', 'no_courier_found')?.status).toBe('cancelled');
  });

  it('ignores a cancellation for food that already left, or an order the restaurant rejected', () => {
    for (const status of ['picked_up', 'delivered', 'rejected', 'cancelled'] as const) {
      expect(onOrderCancelled(status, 'customer_cancelled')).toBeNull();
    }
  });

  it('marks pickup only from preparing or ready', () => {
    expect(onPickedUp('ready', now)).toEqual({ status: 'picked_up', pickedUpAt: now });
    expect(onPickedUp('preparing', now)?.status).toBe('picked_up');
    expect(onPickedUp('cancelled', now)).toBeNull();
  });

  it('marks delivery even when the pick-up event never arrived', () => {
    for (const status of ['preparing', 'ready', 'picked_up'] as const) {
      expect(onDelivered(status)).toEqual({ status: 'delivered' });
    }
    for (const status of ['new', 'delivered', 'cancelled', 'rejected'] as const) {
      expect(onDelivered(status)).toBeNull();
    }
  });
});

describe('board and history', () => {
  it('keeps an order on the board until it is delivered', () => {
    expect(ACTIVE_STATUSES).toContain('picked_up');
    expect(HISTORY_STATUSES).not.toContain('picked_up');
  });

  it('puts every status in exactly one of the two lists', () => {
    for (const status of BOARD_STATUSES) {
      expect(ACTIVE_STATUSES.includes(status)).not.toBe(HISTORY_STATUSES.includes(status));
    }
  });
});
