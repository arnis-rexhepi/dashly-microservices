import fastifySwagger from '@fastify/swagger';
import {
  BEARER_AUTH_SCHEME,
  createServer,
  type AccessTokenVerifier,
  type HealthCheck,
  type Logger,
} from '@dashly/node-kit';
import type { FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { adminRoutes } from './http/routes/admin.js';
import { paymentRoutes } from './http/routes/payments.js';
import { webhookRoutes } from './http/routes/webhooks.js';
import type { PaymentService } from './payments/service.js';
import type { StripeWebhookVerifier } from './providers/stripe-webhooks.js';

export interface AppDeps {
  logger: Logger;
  version: string;
  auth: Pick<AccessTokenVerifier, 'require'>;
  service: Pick<PaymentService, 'getForOrder' | 'confirm' | 'list' | 'onWebhook'>;
  webhookVerifier?: StripeWebhookVerifier | undefined;
  checks?: Record<string, HealthCheck>;
}

/** Builds the HTTP app: shared server behaviour from node-kit, Zod validation, OpenAPI and the routes. */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = createServer({
    service: 'payment',
    version: deps.version,
    logger: deps.logger,
    ...(deps.checks ? { checks: deps.checks } : {}),
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(fastifySwagger, {
    openapi: {
      info: {
        title: 'Dashly payment service',
        description:
          'Payments for Dashly orders: Stripe test mode or the built-in fake provider, and refunds.',
        version: deps.version,
      },
      components: {
        securitySchemes: { bearerAuth: BEARER_AUTH_SCHEME },
      },
    },
    transform: jsonSchemaTransform,
  });

  await app.register(paymentRoutes, { auth: deps.auth, service: deps.service });
  await app.register(adminRoutes, { auth: deps.auth, service: deps.service });
  await app.register(webhookRoutes, { verifier: deps.webhookVerifier, service: deps.service });

  app.get('/openapi.json', { schema: { hide: true } }, () => app.swagger());
  return app;
}
