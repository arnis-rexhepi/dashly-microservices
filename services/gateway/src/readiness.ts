import type { HealthCheck } from '@dashly/node-kit';
import type { Redis } from 'ioredis';
import { getJson } from './http-client.js';

/** The gateway is ready when its rate-limit store answers and it can load the keys that verify tokens. */
export function readinessChecks(options: {
  redis: Redis;
  jwksUrl: string;
}): Record<string, HealthCheck> {
  return {
    redis: async () => {
      await options.redis.ping();
    },
    jwks: async () => {
      const { status, body } = await getJson(options.jwksUrl, { timeoutMs: 1_500 });
      const keys = (body as { keys?: unknown } | undefined)?.keys;
      if (status !== 200 || !Array.isArray(keys) || keys.length === 0) {
        throw new Error(`auth jwks unavailable (status ${status})`);
      }
    },
  };
}
