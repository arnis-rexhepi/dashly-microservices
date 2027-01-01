import { describe, expect, it } from 'vitest';
import { CardDeclinedError, FakeProvider, IntentCanceledError } from '../../src/providers/fake.js';

const ORDER_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const input = { orderId: ORDER_ID, customerId: 'c1', amount: 940, currency: 'EUR' };

describe('FakeProvider', () => {
  it('creates a deterministic intent per order', async () => {
    const provider = new FakeProvider();
    const first = await provider.createIntent(input);
    const second = await provider.createIntent(input);
    expect(first).toEqual({
      id: `fake_pi_${ORDER_ID}`,
      clientSecret: `fake_secret_${ORDER_ID}`,
      status: 'requires_payment',
    });
    expect(second).toEqual(first);
  });

  it('succeeds a payment and reports it on retrieve', async () => {
    const provider = new FakeProvider();
    const intent = await provider.createIntent(input);
    await provider.pay(intent.id, 'success');
    expect((await provider.retrieve(intent.id)).status).toBe('succeeded');
    // Paying again is harmless.
    await expect(provider.pay(intent.id, 'success')).resolves.toBeUndefined();
  });

  it('declines without changing the intent', async () => {
    const provider = new FakeProvider();
    const intent = await provider.createIntent(input);
    await expect(provider.pay(intent.id, 'decline')).rejects.toBeInstanceOf(CardDeclinedError);
    expect((await provider.retrieve(intent.id)).status).toBe('requires_payment');
  });

  it('refuses payment after cancel', async () => {
    const provider = new FakeProvider();
    const intent = await provider.createIntent(input);
    await expect(provider.cancel(intent.id)).resolves.toBe('canceled');
    await expect(provider.pay(intent.id, 'success')).rejects.toBeInstanceOf(IntentCanceledError);
  });

  it('reports a paid intent instead of cancelling it', async () => {
    const provider = new FakeProvider();
    const intent = await provider.createIntent(input);
    await provider.pay(intent.id, 'success');
    await expect(provider.cancel(intent.id)).resolves.toBe('succeeded');
  });

  it('refunds with an id derived from the order', async () => {
    const provider = new FakeProvider();
    await expect(
      provider.refund({ intentId: `fake_pi_${ORDER_ID}`, orderId: ORDER_ID, amount: 100 }),
    ).resolves.toEqual({
      id: `fake_re_${ORDER_ID}`,
      status: 'succeeded',
    });
  });
});
