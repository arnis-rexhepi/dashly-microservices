import { currentUser, type AccessTokenVerifier } from '@dashly/node-kit';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { PaymentService } from '../../payments/service.js';
import {
  bearerAuth,
  confirmBody,
  errorSchema,
  orderParams,
  paymentViewSchema,
} from '../schemas.js';

export interface PaymentRoutesOptions {
  auth: Pick<AccessTokenVerifier, 'require'>;
  service: Pick<PaymentService, 'getForOrder' | 'confirm'>;
}

/** Customer-facing payment endpoints. */
export const paymentRoutes: FastifyPluginCallbackZod<PaymentRoutesOptions> = (
  app,
  { auth, service },
  done,
) => {
  app.get(
    '/payments/orders/:orderId',
    {
      // Checking the token first means anonymous callers learn nothing, not even validation details.
      onRequest: auth.require('customer', 'admin'),
      schema: {
        summary: "Get an order's payment",
        description:
          'Returns 404 until the order has been processed by the payment service; the client retries briefly.',
        tags: ['payments'],
        security: bearerAuth,
        params: orderParams,
        response: { 200: paymentViewSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    (request) => service.getForOrder(request.params.orderId, currentUser(request)),
  );

  app.post(
    '/payments/orders/:orderId/confirm',
    {
      onRequest: auth.require('customer'),
      schema: {
        summary: 'Confirm that the customer paid',
        description:
          'Fake provider: pass the outcome of the test payment. Stripe: the payment intent is read back from Stripe. Safe to call more than once.',
        tags: ['payments'],
        security: bearerAuth,
        params: orderParams,
        body: confirmBody,
        response: {
          200: paymentViewSchema,
          401: errorSchema,
          402: errorSchema,
          403: errorSchema,
          404: errorSchema,
          409: errorSchema,
          422: errorSchema,
        },
      },
    },
    (request) =>
      service.confirm(
        request.params.orderId,
        currentUser(request),
        request.body?.outcome,
        request.id,
      ),
  );
  done();
};
