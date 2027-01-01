import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { MAX_PHOTO_BYTES } from '@dashly/contracts';
import {
  createServer,
  type AccessTokenVerifier,
  type HealthCheck,
  type Logger,
} from '@dashly/node-kit';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { replayDeadLetters } from './admin/dlq-replay.js';
import { PrometheusClient } from './admin/prometheus.js';
import { RabbitManagementClient, vhostOf } from './admin/queues.js';
import { registerAdminRoutes } from './admin/routes.js';
import { serviceUrls, type Config } from './config.js';
import { registerDocs } from './docs/docs.js';
import { registerEdgeGuard } from './edge/guard.js';
import {
  createRateLimiter,
  DEFAULT_RATE_LIMITS,
  type RateLimitSettings,
} from './edge/rate-limit.js';
import { registerProxies, type ProxyTimeouts } from './proxy/register.js';

/** Largest request body the gateway accepts: plenty for JSON, too small for abuse. */
export const BODY_LIMIT = 1024 * 1024;

/** Everything the gateway app is built from; tests swap in fakes. */
export interface AppOptions {
  config: Config;
  logger: Logger;
  verifier: Pick<AccessTokenVerifier, 'verify' | 'require'>;
  /** Rate-limit store. Null keeps counters in memory (tests, or one replica). */
  redis: Redis | null;
  /** Checks for /health/ready. */
  checks?: Record<string, HealthCheck>;
  rateLimits?: RateLimitSettings;
  proxyTimeouts?: ProxyTimeouts;
}

/**
 * Builds the gateway: security headers and CORS, the edge guard (auth and rate
 * limits), the gateway's own endpoints, then the proxies to every service.
 */
export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { config, logger, redis } = options;
  const urls = serviceUrls(config);

  const app = createServer({
    service: 'gateway',
    version: config.SERVICE_VERSION,
    logger,
    checks: options.checks ?? {},
    exposeMetrics: false,
    fastifyOptions: { trustProxy: config.TRUST_PROXY, bodyLimit: BODY_LIMIT },
  });

  await app.register(helmet, {
    // The gateway serves JSON, so pages may not load anything from it or frame it.
    // Swagger UI sets its own, looser policy on the docs pages.
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    // The web app lives on another port or subdomain of the same site.
    crossOriginResourcePolicy: { policy: 'same-site' },
  });

  // Registered before the proxies so @fastify/cors answers preflights itself
  // instead of forwarding them upstream.
  await app.register(cors, {
    origin: config.CORS_ORIGINS,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-ID'],
    exposedHeaders: [
      'X-Request-ID',
      'Retry-After',
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
    ],
    maxAge: 600,
  });

  const limiter = await createRateLimiter(app, {
    redis,
    settings: options.rateLimits ?? DEFAULT_RATE_LIMITS,
  });
  registerEdgeGuard(app, {
    verifier: options.verifier,
    limiter,
    bodyLimit: BODY_LIMIT,
    // The restaurant service applies the same limit to the photo itself.
    photoBodyLimit: MAX_PHOTO_BYTES,
  });

  // Docs first: @fastify/swagger only sees routes declared after it.
  await registerDocs(app, { urls, version: config.SERVICE_VERSION });

  app.get('/api/health', { schema: { tags: ['Gateway'], summary: 'The gateway is running' } }, () =>
    Promise.resolve({ status: 'up' }),
  );

  registerAdminRoutes(app, {
    auth: options.verifier,
    services: urls,
    version: config.SERVICE_VERSION,
    pingRedis: async () => {
      if (!redis) return;
      await redis.ping();
    },
    rabbit: new RabbitManagementClient({
      baseUrl: config.RABBITMQ_MANAGEMENT_URL,
      user: config.RABBITMQ_USER,
      password: config.RABBITMQ_PASSWORD,
      vhost: vhostOf(config.RABBITMQ_URL),
    }),
    prometheus: new PrometheusClient({ baseUrl: config.PROMETHEUS_URL }),
    replay: (dlq, limit) => replayDeadLetters({ url: config.RABBITMQ_URL, dlq, limit, logger }),
  });

  await registerProxies(app, {
    urls,
    ...(options.proxyTimeouts ? { timeouts: options.proxyTimeouts } : {}),
  });
  return app;
}
