import { AppError } from '@dashly/node-kit';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { WebhookTooEarlyError } from '../../payments/errors.js';
import type { PaymentService } from '../../payments/service.js';
import {
  InvalidSignatureError,
  type StripeWebhookVerifier,
} from '../../providers/stripe-webhooks.js';
import { errorSchema } from '../schemas.js';

export interface WebhookRoutesOptions {
  /** Undefined when STRIPE_WEBHOOK_SECRET is not set; the endpoint then answers 404. */
  verifier: StripeWebhookVerifier | undefined;
  service: Pick<PaymentService, 'onWebhook'>;
}

/** Stripe's webhook endpoint. Public: Stripe proves who it is with a signature instead of a token. */
export const webhookRoutes: FastifyPluginCallbackZod<WebhookRoutesOptions> = (
  app,
  { verifier, service },
  done,
) => {
  // The signature covers the exact bytes Stripe sent, so this route keeps the raw
  // body instead of parsing JSON. The parser only applies inside this plugin.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  app.post(
    '/payments/webhooks/stripe',
    {
      schema: {
        summary: 'Receive Stripe webhooks',
        description:
          'Verified with the Stripe-Signature header. Handles payment_intent.succeeded and refund updates.',
        tags: ['webhooks'],
        headers: z.object({ 'stripe-signature': z.string().optional() }),
        response: {
          200: z.object({ received: z.literal(true) }),
          400: errorSchema,
          404: errorSchema,
          503: errorSchema,
        },
      },
    },
    async (request) => {
      if (!verifier) throw AppError.notFound('Stripe webhook endpoint');
      if (!Buffer.isBuffer(request.body))
        throw AppError.badRequest('invalid_payload', 'Expected a JSON body.');

      let event;
      try {
        event = verifier.parse(request.body, request.headers['stripe-signature']);
      } catch (error) {
        if (error instanceof InvalidSignatureError) {
          request.log.warn('stripe webhook with an invalid signature rejected');
          throw AppError.badRequest('invalid_signature', 'The webhook signature is not valid.');
        }
        throw error;
      }

      try {
        await service.onWebhook(event);
      } catch (error) {
        // Stripe retries webhooks that fail, which is exactly what an early webhook needs.
        if (error instanceof WebhookTooEarlyError) {
          throw new AppError(
            503,
            'retry_later',
            'Not ready for this webhook yet, send it again later.',
          );
        }
        throw error;
      }
      request.log.info({ stripeEvent: event.eventId, kind: event.kind }, 'stripe webhook handled');
      return { received: true as const };
    },
  );
  done();
};
