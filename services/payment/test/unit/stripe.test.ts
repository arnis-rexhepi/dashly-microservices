import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { intentStatus, refundStatus } from '../../src/providers/stripe.js';
import {
  InvalidSignatureError,
  StripeWebhookVerifier,
} from '../../src/providers/stripe-webhooks.js';

const SECRET = 'whsec_test_secret';

/** A body and a Stripe-Signature header made the way Stripe makes them. */
function signed(
  event: Record<string, unknown>,
  secret = SECRET,
): { body: Buffer; signature: string } {
  const payload = JSON.stringify({ object: 'event', api_version: '2026-12-16', ...event });
  return {
    body: Buffer.from(payload),
    signature: Stripe.webhooks.generateTestHeaderString({ payload, secret }),
  };
}

describe('StripeWebhookVerifier', () => {
  const verifier = new StripeWebhookVerifier(SECRET);

  it('accepts a correctly signed payment_intent.succeeded', () => {
    const { body, signature } = signed({
      id: 'evt_1',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_123', object: 'payment_intent', status: 'succeeded' } },
    });
    expect(verifier.parse(body, signature)).toEqual({
      kind: 'intent_succeeded',
      eventId: 'evt_1',
      intentId: 'pi_123',
    });
  });

  it('turns refund updates into refund events with our order id', () => {
    const { body, signature } = signed({
      id: 'evt_2',
      type: 'refund.updated',
      data: {
        object: { id: 're_1', object: 'refund', status: 'succeeded', metadata: { orderId: 'o-1' } },
      },
    });
    expect(verifier.parse(body, signature)).toEqual({
      kind: 'refund_updated',
      eventId: 'evt_2',
      refundId: 're_1',
      status: 'succeeded',
      orderId: 'o-1',
    });
  });

  it('ignores events it does not handle', () => {
    const { body, signature } = signed({
      id: 'evt_3',
      type: 'customer.created',
      data: { object: { id: 'cus_1' } },
    });
    expect(verifier.parse(body, signature)).toEqual({
      kind: 'ignored',
      eventId: 'evt_3',
      type: 'customer.created',
    });
  });

  it('rejects a body changed after signing', () => {
    const { body, signature } = signed({
      id: 'evt_4',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_1' } },
    });
    const tampered = Buffer.from(body.toString().replace('pi_1', 'pi_2'));
    expect(() => verifier.parse(tampered, signature)).toThrow(InvalidSignatureError);
  });

  it('rejects a signature made with another secret', () => {
    const { body, signature } = signed(
      { id: 'evt_5', type: 'payment_intent.succeeded', data: { object: { id: 'pi_1' } } },
      'whsec_other',
    );
    expect(() => verifier.parse(body, signature)).toThrow(InvalidSignatureError);
  });

  it('rejects a missing signature', () => {
    const { body } = signed({
      id: 'evt_6',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_1' } },
    });
    expect(() => verifier.parse(body, undefined)).toThrow(InvalidSignatureError);
  });
});

describe('Stripe status mapping', () => {
  it('maps intent statuses', () => {
    expect(intentStatus('succeeded')).toBe('succeeded');
    expect(intentStatus('canceled')).toBe('canceled');
    expect(intentStatus('processing')).toBe('processing');
    expect(intentStatus('requires_capture')).toBe('processing');
    expect(intentStatus('requires_payment_method')).toBe('requires_payment');
    expect(intentStatus('requires_action')).toBe('requires_payment');
  });

  it('maps refund statuses', () => {
    expect(refundStatus('succeeded')).toBe('succeeded');
    expect(refundStatus('pending')).toBe('pending');
    expect(refundStatus('requires_action')).toBe('pending');
    expect(refundStatus('failed')).toBe('failed');
    expect(refundStatus('canceled')).toBe('failed');
  });
});
