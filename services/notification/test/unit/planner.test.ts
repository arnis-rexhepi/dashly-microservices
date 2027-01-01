import { describe, expect, it } from 'vitest';
import { planEmail } from '../../src/email/planner.js';
import { NotYetKnownError } from '../../src/errors.js';
import { example, FakeDirectory, IDS } from '../helpers.js';

const ctx = { webUrl: 'http://localhost:3000' };

describe('planEmail', () => {
  it('welcomes a new user at the address in the event', async () => {
    const planned = await planEmail(example('user.registered'), new FakeDirectory(), ctx);
    expect(planned).toMatchObject({ template: 'welcome', to: 'arta@example.com' });
  });

  it('confirms a paid order with the items and total from the event', async () => {
    const planned = await planEmail(example('order.paid'), FakeDirectory.withExampleOrder(), ctx);
    expect(planned?.template).toBe('order_confirmed');
    expect(planned?.to).toBe('arta@example.com');
    expect(planned?.content.subject).toContain('Qebaptore te Sheshi');
    expect(planned?.content.text).toContain('€9.40');
  });

  it('falls back to the restaurant projection for the restaurant name', async () => {
    const directory = FakeDirectory.withExampleOrder();
    directory.orders.clear();
    const planned = await planEmail(example('order.paid'), directory, ctx);
    expect(planned?.content.subject).toContain('Qebaptore te Sheshi');
  });

  it('retries later when the customer is not known yet', async () => {
    const directory = FakeDirectory.withExampleOrder();
    directory.users.clear();
    await expect(planEmail(example('order.paid'), directory, ctx)).rejects.toBeInstanceOf(
      NotYetKnownError,
    );
    await expect(planEmail(example('payment.refunded'), directory, ctx)).rejects.toBeInstanceOf(
      NotYetKnownError,
    );
    await expect(planEmail(example('delivery.delivered'), directory, ctx)).rejects.toBeInstanceOf(
      NotYetKnownError,
    );
  });

  it('retries a delivery email until the order is known', async () => {
    const directory = FakeDirectory.withExampleOrder();
    directory.orders.clear();
    await expect(planEmail(example('delivery.delivered'), directory, ctx)).rejects.toThrow(
      IDS.order,
    );
  });

  it('sends the refund email even without the order summary', async () => {
    const directory = FakeDirectory.withExampleOrder();
    directory.orders.clear();
    const planned = await planEmail(example('payment.refunded'), directory, ctx);
    expect(planned).toMatchObject({ template: 'refund_issued', to: 'arta@example.com' });
  });

  it('sends the delivered email to the order customer', async () => {
    const planned = await planEmail(
      example('delivery.delivered'),
      FakeDirectory.withExampleOrder(),
      ctx,
    );
    expect(planned).toMatchObject({ template: 'order_delivered', to: 'arta@example.com' });
  });

  it('sends nothing for other events', async () => {
    expect(
      await planEmail(example('order.created'), FakeDirectory.withExampleOrder(), ctx),
    ).toBeNull();
    expect(
      await planEmail(example('delivery.location_updated'), FakeDirectory.withExampleOrder(), ctx),
    ).toBeNull();
  });
});
