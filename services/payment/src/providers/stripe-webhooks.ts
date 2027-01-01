import Stripe from 'stripe';
import type { RefundStatus } from '../domain/payment-rules.js';
import { refundStatus } from './stripe.js';

/** A Stripe webhook reduced to what the payment service acts on. */
export type WebhookEvent =
  | { kind: 'intent_succeeded'; eventId: string; intentId: string }
  | {
      kind: 'refund_updated';
      eventId: string;
      refundId: string;
      status: RefundStatus;
      /** Set on refunds Dashly created itself. */
      orderId?: string | undefined;
    }
  | { kind: 'ignored'; eventId: string; type: string };

/** The signature header was missing or did not match. */
export class InvalidSignatureError extends Error {
  constructor(cause: unknown) {
    super('invalid Stripe webhook signature', { cause });
    this.name = 'InvalidSignatureError';
  }
}

const REFUND_EVENTS = new Set([
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.refund.updated',
]);

/**
 * Checks that a webhook really comes from Stripe (an HMAC of the raw body with the
 * endpoint secret, plus a timestamp against replays) and turns it into a WebhookEvent.
 */
export class StripeWebhookVerifier {
  constructor(private readonly secret: string) {}

  /** Throws InvalidSignatureError when the body was not signed by Stripe. */
  parse(rawBody: Buffer, signature: string | undefined): WebhookEvent {
    let event: Stripe.Event;
    try {
      if (!signature) throw new Error('missing Stripe-Signature header');
      event = Stripe.webhooks.constructEvent(rawBody, signature, this.secret);
    } catch (error) {
      throw new InvalidSignatureError(error);
    }

    if (event.type === 'payment_intent.succeeded') {
      return { kind: 'intent_succeeded', eventId: event.id, intentId: event.data.object.id };
    }
    if (REFUND_EVENTS.has(event.type)) {
      const refund = event.data.object as Stripe.Refund;
      return {
        kind: 'refund_updated',
        eventId: event.id,
        refundId: refund.id,
        status: refundStatus(refund.status),
        orderId: refund.metadata?.orderId,
      };
    }
    return { kind: 'ignored', eventId: event.id, type: event.type };
  }
}
