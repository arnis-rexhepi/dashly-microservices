import { TokenVerifier, createLogger } from '@dashly/node-kit';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { buildApp } from '../../src/app.js';
import { configSchema, type Config } from '../../src/config.js';
import type { RateLimitSettings } from '../../src/edge/rate-limit.js';
import { DEAD_URL } from './upstream.js';

/** Settings for a gateway under test; every upstream defaults to "down". */
export function testConfig(overrides: Record<string, string> = {}): Config {
  return configSchema.parse({
    NODE_ENV: 'test',
    PORT: '8080',
    LOG_LEVEL: 'fatal',
    SERVICE_VERSION: 'test',
    REDIS_URL: 'redis://127.0.0.1:6379/0',
    AUTH_JWKS_URL: `${DEAD_URL}/.well-known/jwks.json`,
    CORS_ORIGINS: 'http://localhost:3000',
    AUTH_URL: DEAD_URL,
    RESTAURANT_URL: DEAD_URL,
    ORDER_URL: DEAD_URL,
    PAYMENT_URL: DEAD_URL,
    DELIVERY_URL: DEAD_URL,
    NOTIFICATION_URL: DEAD_URL,
    RABBITMQ_URL: 'amqp://guest:guest@127.0.0.1:1',
    RABBITMQ_MANAGEMENT_URL: DEAD_URL,
    RABBITMQ_USER: 'guest',
    RABBITMQ_PASSWORD: 'guest',
    PROMETHEUS_URL: DEAD_URL,
    ...overrides,
  });
}

/** Builds a gateway with an in-memory rate limit store unless a Redis client is given. */
export async function testApp(options: {
  env?: Record<string, string>;
  rateLimits?: RateLimitSettings;
  redis?: Redis | null;
}): Promise<FastifyInstance> {
  const config = testConfig(options.env);
  const app = await buildApp({
    config,
    logger: createLogger('gateway', 'fatal'),
    verifier: new TokenVerifier(config.AUTH_JWKS_URL),
    redis: options.redis ?? null,
    rateLimits: options.rateLimits ?? { perMinute: 1000, credentialsPerMinute: 1000 },
    proxyTimeouts: { connectMs: 500, responseMs: 2_000 },
  });
  await app.ready();
  return app;
}
