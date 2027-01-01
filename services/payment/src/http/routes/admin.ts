import type { AccessTokenVerifier } from '@dashly/node-kit';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { PaymentService } from '../../payments/service.js';
import { adminListQuery, adminListSchema, bearerAuth, errorSchema } from '../schemas.js';

export interface AdminRoutesOptions {
  auth: Pick<AccessTokenVerifier, 'require'>;
  service: Pick<PaymentService, 'list'>;
}

/** Admin-only payment endpoints. */
export const adminRoutes: FastifyPluginCallbackZod<AdminRoutesOptions> = (
  app,
  { auth, service },
  done,
) => {
  app.get(
    '/admin/payments',
    {
      onRequest: auth.require('admin'),
      schema: {
        summary: 'List all payments, newest first',
        tags: ['admin'],
        security: bearerAuth,
        querystring: adminListQuery,
        response: { 200: adminListSchema, 401: errorSchema, 403: errorSchema, 422: errorSchema },
      },
    },
    (request) => service.list(request.query),
  );
  done();
};
