import { PermanentError } from '@dashly/node-kit';
import { describe, expect, it, vi } from 'vitest';
import { createMessageHandler, paymentConsumer } from '../../src/messaging/consumer.js';
import { messageFor } from '../support/fixtures.js';

function handlers() {
  return {
    onOrderCreated: vi.fn(() => Promise.resolve()),
    onOrderCancelled: vi.fn(() => Promise.resolve()),
    onRefundRequested: vi.fn(() => Promise.resolve()),
  };
}

describe('payment consumer', () => {
  it('listens on payment.events for the three messages it handles', () => {
    const spec = paymentConsumer(handlers());
    expect(spec.queue).toBe('payment.events');
    expect(spec.bindings).toEqual([
      'order.created.v1',
      'order.cancelled.v1',
      'payment.refund_requested.v1',
    ]);
  });

  it('routes each message to its use case', async () => {
    const h = handlers();
    const handle = createMessageHandler(h);
    await handle(messageFor('order.created'));
    await handle(messageFor('order.cancelled'));
    await handle(messageFor('payment.refund_requested'));
    expect(h.onOrderCreated).toHaveBeenCalledTimes(1);
    expect(h.onOrderCancelled).toHaveBeenCalledTimes(1);
    expect(h.onRefundRequested).toHaveBeenCalledTimes(1);
  });

  it('sends unexpected messages straight to the dead-letter queue', async () => {
    await expect(createMessageHandler(handlers())(messageFor('order.paid'))).rejects.toBeInstanceOf(
      PermanentError,
    );
  });
});
