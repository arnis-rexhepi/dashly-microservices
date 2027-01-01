import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getValidator, type EventEnvelope } from '@dashly/contracts';
import type { IncomingMessage } from '@dashly/node-kit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  BoardEventsHandler,
  CONSUMED_EVENTS,
  OrderNotOnBoardYetError,
} from '../src/board/board-events.handler.js';
import { createTestApp, type TestApp } from './support/app.js';
import { IDS } from './support/fakes.js';

vi.mock('../src/db/search-document.js', () => ({ refreshSearchDocument: () => Promise.resolve() }));

const validator = getValidator();

function example(type: string): EventEnvelope {
  const path = fileURLToPath(import.meta.resolve(`@dashly/contracts/examples/${type}.v1.json`));
  return JSON.parse(readFileSync(path, 'utf8')) as EventEnvelope;
}

const message = (envelope: EventEnvelope): IncomingMessage => ({ envelope, attempt: 0 });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.app.close();
});

describe('events this service publishes match their schemas', () => {
  it('restaurant.created, order_accepted, order_rejected and order_ready', async () => {
    const auth = (user: string) => ({ authorization: `Bearer ${user}` });
    await t.app.inject({
      method: 'POST',
      url: '/partner/restaurant',
      headers: auth('owner-none'),
      payload: {
        name: 'Bistro i Ri',
        cuisines: ['albanian'],
        address: {
          line: 'Rr. Luan Haradinaj 27, Prishtinë',
          location: { lat: 42.6627, lng: 21.1593 },
        },
        priceLevel: 2,
        deliveryFee: 150,
        minOrder: 800,
        prepTimeMinutes: 20,
        openingHours: [],
      },
    });
    await t.app.inject({
      method: 'POST',
      url: `/partner/orders/${IDS.orderNew}/accept`,
      headers: auth('owner-a'),
      payload: { prepTimeMinutes: 15 },
    });
    await t.app.inject({
      method: 'POST',
      url: `/partner/orders/${IDS.orderNew}/ready`,
      headers: auth('owner-a'),
    });
    await t.app.inject({
      method: 'POST',
      url: `/partner/orders/${IDS.orderOfB}/reject`,
      headers: auth('owner-b'),
      payload: { reason: 'Closed early' },
    });

    const published = t.db.outboxRows.map((row) => row.routingKey);
    expect(published).toEqual([
      'restaurant.created.v1',
      'restaurant.order_accepted.v1',
      'restaurant.order_ready.v1',
      'restaurant.order_rejected.v1',
    ]);
    for (const row of t.db.outboxRows) {
      const result = validator.validate(row.payload);
      expect(result.ok, JSON.stringify(result)).toBe(true);
    }
  });
});

describe('events this service consumes parse from the shared examples', () => {
  it.each(CONSUMED_EVENTS)('%s example is valid', (type) => {
    expect(validator.validate(example(type)).ok).toBe(true);
  });

  it('builds a board row from order.paid and ignores a redelivery', async () => {
    const handler = t.app.get(BoardEventsHandler);
    const paid = example('order.paid') as EventEnvelope<'order.paid'>;
    await handler.handle(message(paid));
    const row = t.board.rows.get(paid.data.orderId);
    expect(row).toMatchObject({
      status: 'new',
      restaurantId: paid.data.restaurantId,
      customerName: paid.data.customerName,
      total: paid.data.total,
      respondBy: new Date(paid.data.respondBy),
    });
    await expect(handler.handle(message(paid))).rejects.toThrow('message already processed');
  });

  it('applies courier_assigned, picked_up, a late cancellation and delivery in turn', async () => {
    const handler = t.app.get(BoardEventsHandler);
    const orderId = (example('order.paid') as EventEnvelope<'order.paid'>).data.orderId;
    t.board.rows.set(orderId, { ...t.board.rows.get(orderId)!, status: 'ready' });

    const assigned = example(
      'delivery.courier_assigned',
    ) as EventEnvelope<'delivery.courier_assigned'>;
    await handler.handle(message(assigned));
    expect(t.board.rows.get(orderId)).toMatchObject({
      courierName: assigned.data.courierName,
      courierVehicle: assigned.data.vehicle,
    });

    await handler.handle(message(example('delivery.picked_up')));
    expect(t.board.rows.get(orderId)?.status).toBe('picked_up');

    // A cancellation that arrives after pickup must not undo it.
    await handler.handle(message(example('order.cancelled')));
    expect(t.board.rows.get(orderId)?.status).toBe('picked_up');

    await handler.handle(message(example('delivery.delivered')));
    expect(t.board.rows.get(orderId)?.status).toBe('delivered');
  });

  it('retries an update for an order that has not arrived yet', async () => {
    const handler = t.app.get(BoardEventsHandler);
    const early = example('delivery.picked_up') as EventEnvelope<'delivery.picked_up'>;
    const envelope = {
      ...early,
      id: '00000000-0000-4000-8000-0000000000ff',
      data: { ...early.data, orderId: '00000000-0000-4000-8000-0000000000ee' },
    };
    await expect(handler.handle(message(envelope))).rejects.toBeInstanceOf(OrderNotOnBoardYetError);
  });

  it('ignores a cancellation of an order that was never paid', async () => {
    const handler = t.app.get(BoardEventsHandler);
    const cancelled = example('order.cancelled') as EventEnvelope<'order.cancelled'>;
    const unpaid = {
      ...cancelled,
      id: '00000000-0000-4000-8000-0000000000fe',
      data: {
        ...cancelled.data,
        orderId: '00000000-0000-4000-8000-0000000000ed',
        reason: 'payment_timeout' as const,
        refundRequired: false,
      },
    };
    await expect(handler.handle(message(unpaid))).resolves.toBeUndefined();
  });
});
