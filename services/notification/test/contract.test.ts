import { EVENT_TYPES, getValidator, parseRoutingKey, type EventType } from '@dashly/contracts';
import { describe, expect, it } from 'vitest';
import { EVENTS_BINDINGS } from '../src/consumer.js';
import { EMAIL_EVENTS, planEmail } from '../src/email/planner.js';
import { orderSummaryFrom, PROJECTED_EVENTS } from '../src/projections/projector.js';
import { topicsForEvent } from '../src/live/routing.js';
import { example, FakeDirectory } from './helpers.js';

// Notification only consumes; it publishes nothing. These tests prove that every
// message it reads, as the producers document it, passes the shared schema and can
// be handled by this service's code.
describe('consumed event contracts', () => {
  const validator = getValidator();

  it.each(EVENT_TYPES.map((type) => [type]))(
    'the %s example validates and routes to live topics',
    (type) => {
      const result = validator.validate(example(type));
      expect(result.ok ? [] : result.errors).toEqual([]);
      if (result.ok) expect(topicsForEvent(result.envelope).length).toBeGreaterThan(0);
    },
  );

  it('binds the durable queue to every projected and emailed event, version 1', () => {
    const bound = EVENTS_BINDINGS.map((key) => parseRoutingKey(key));
    const expected = new Set<EventType>([...PROJECTED_EVENTS, ...EMAIL_EVENTS]);
    expect(bound.every((key) => key?.version === 1)).toBe(true);
    expect(new Set(bound.map((key) => key?.type))).toEqual(expected);
  });

  it.each(EMAIL_EVENTS.map((type) => [type]))(
    'renders an email from the %s example',
    async (type) => {
      const planned = await planEmail(example(type), FakeDirectory.withExampleOrder(), {
        webUrl: 'http://localhost:3000',
      });
      expect(planned?.to).toMatch(/@/);
    },
  );

  it('builds the order summary from the order.created example', () => {
    expect(orderSummaryFrom(example('order.created').data)).toEqual({
      orderId: '0f8fad5b-d9cb-469f-a165-70867728950e',
      customerId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      restaurantId: 'a3bb189e-8bf9-4888-9912-ace4e6543002',
      restaurantName: 'Qebaptore te Sheshi',
      items: [{ name: 'Qebapa, 10 pieces', quantity: 2, unitPrice: 400 }],
      total: 940,
      currency: 'EUR',
      deliveryAddress: 'Rr. Fehmi Agani 20, Prishtinë',
    });
  });
});
