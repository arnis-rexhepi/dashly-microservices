import { EVENT_TYPES, type EventType } from '@dashly/contracts';
import { describe, expect, it } from 'vitest';
import { orderIdToLookUp, toLiveEvent, topicsForEvent } from '../../src/live/routing.js';
import { example, IDS } from '../helpers.js';

const order = `order:${IDS.order}`;
const restaurant = `restaurant:${IDS.restaurant}`;
const courier = `courier:${IDS.courier}`;
const customer = `user:${IDS.customer}`;
const known = { restaurantId: IDS.restaurant, courierId: IDS.courier };

describe('topicsForEvent', () => {
  it.each<[EventType, string[]]>([
    ['user.registered', ['admin']],
    ['restaurant.created', [`user:${IDS.owner}`, restaurant, 'admin']],
    ['order.created', [order, customer, 'admin']],
    ['order.paid', [order, customer, restaurant, 'admin']],
    ['order.status_changed', [order, customer, restaurant, 'admin']],
    ['order.cancelled', [order, customer, restaurant, 'admin']],
    ['payment.succeeded', [order, customer, 'admin']],
    ['payment.refunded', [order, customer, 'admin']],
    ['payment.refund_requested', ['admin']],
    ['delivery.assignment_requested', ['admin']],
    ['restaurant.order_accepted', [order, restaurant, 'admin']],
    ['restaurant.order_rejected', [order, restaurant, 'admin']],
    ['restaurant.order_ready', [order, restaurant, 'admin']],
    ['delivery.courier_offered', [courier, 'admin']],
    ['delivery.location_updated', [order, courier, 'admin']],
  ])('routes %s without a lookup', (type, topics) => {
    expect(orderIdToLookUp(example(type))).toBeNull();
    expect(topicsForEvent(example(type))).toEqual(topics);
  });

  it.each<[EventType, string[]]>([
    ['delivery.courier_assigned', [order, courier, restaurant, 'admin']],
    ['delivery.picked_up', [order, courier, restaurant, 'admin']],
    ['delivery.delivered', [order, courier, restaurant, 'admin']],
    ['delivery.no_courier_found', [order, restaurant, courier, 'admin']],
  ])('routes %s to the restaurant found in the order projection', (type, topics) => {
    expect(orderIdToLookUp(example(type))).toBe(IDS.order);
    expect(topicsForEvent(example(type), known)).toEqual(topics);
  });

  it('still reaches the order and courier when the order projection is missing', () => {
    expect(topicsForEvent(example('delivery.courier_assigned'), null)).toEqual([
      order,
      courier,
      'admin',
    ]);
    expect(topicsForEvent(example('delivery.no_courier_found'), null)).toEqual([order, 'admin']);
  });

  it('sends status changes to the assigned courier too', () => {
    const event = example('order.status_changed');
    event.data.courierId = IDS.courier;
    expect(topicsForEvent(event)).toContain(courier);
  });

  it('skips the order topic for a courier position outside a delivery', () => {
    const event = example('delivery.location_updated');
    delete event.data.orderId;
    expect(topicsForEvent(event)).toEqual([courier, 'admin']);
  });

  it('sends every event type to the admin feed', () => {
    for (const type of EVENT_TYPES) expect(topicsForEvent(example(type), known)).toContain('admin');
  });
});

describe('toLiveEvent', () => {
  it('keeps only what browsers need', () => {
    const envelope = example('order.paid');
    expect(toLiveEvent(envelope)).toEqual({
      id: envelope.id,
      type: 'order.paid',
      occurredAt: envelope.occurredAt,
      data: envelope.data,
    });
  });
});
