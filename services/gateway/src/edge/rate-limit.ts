import rateLimit, { normalizeIP } from '@fastify/rate-limit';
import { AppError } from '@dashly/node-kit';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { rateLimited } from '../metrics.js';
import { redisRateLimitStore } from './redis-store.js';

/** Request budgets per minute. */
export interface RateLimitSettings {
  /** Every API request, per signed-in user or, without a token, per IP. */
  perMinute: number;
  /** Sign-in and sign-up attempts per IP, to slow down password guessing. */
  credentialsPerMinute: number;
}

export const DEFAULT_RATE_LIMITS: RateLimitSettings = { perMinute: 300, credentialsPerMinute: 10 };

/** Prefix of every rate-limit counter in Redis. */
const KEY_PREFIX = 'gateway:ratelimit:';
const WINDOW_MS = 60_000;
const WARN_EVERY_MS = 30_000;

type Limiter = ReturnType<FastifyInstance['createRateLimit']>;

/** Counts requests and rejects the ones over budget with `429 rate_limited`. */
export interface RateLimiter {
  /** Counts the request; throws a 429 AppError when a budget is used up. */
  check(
    request: FastifyRequest,
    reply: FastifyReply,
    options: { credentials: boolean },
  ): Promise<void>;
}

/** The client's address, with IPv6 addresses grouped by /64 like the plugin does by default. */
function clientKey(request: FastifyRequest): string {
  return normalizeIP(request.ip);
}

/**
 * Registers @fastify/rate-limit (backed by Redis when given, otherwise in memory)
 * and returns a limiter the edge hook calls once the caller is known.
 *
 * When Redis is down the limiter lets requests through and logs a warning: a
 * missing rate limit for a few minutes is far better than taking the whole
 * platform down with it.
 */
export async function createRateLimiter(
  app: FastifyInstance,
  options: { redis: Redis | null; settings: RateLimitSettings },
): Promise<RateLimiter> {
  await app.register(rateLimit, {
    global: false,
    ...(options.redis ? { store: redisRateLimitStore(options.redis, KEY_PREFIX) } : {}),
  });

  const general = app.createRateLimit({
    max: options.settings.perMinute,
    timeWindow: WINDOW_MS,
    keyGenerator: (request) =>
      request.user ? `user:${request.user.id}` : `ip:${clientKey(request)}`,
  });
  const credentials = app.createRateLimit({
    max: options.settings.credentialsPerMinute,
    timeWindow: WINDOW_MS,
    keyGenerator: (request) => `signin:${clientKey(request)}`,
  });

  let lastWarning = 0;
  const consume = async (limiter: Limiter, request: FastifyRequest) => {
    try {
      return await limiter(request);
    } catch (err) {
      if (Date.now() - lastWarning > WARN_EVERY_MS) {
        lastWarning = Date.now();
        request.log.warn({ err }, 'rate limit store unavailable, letting requests through');
      }
      return null;
    }
  };

  return {
    async check(request, reply, { credentials: isCredentialRoute }) {
      const limiters = isCredentialRoute ? [credentials, general] : [general];
      for (const limiter of limiters) {
        const result = await consume(limiter, request);
        if (!result || result.isAllowed) continue;

        if (result.isExceeded) {
          rateLimited.inc({ limit: limiter === general ? 'general' : 'signin' });
          reply.header('retry-after', result.ttlInSeconds);
          throw new AppError(
            429,
            'rate_limited',
            `Too many requests. Please wait ${result.ttlInSeconds} seconds and try again.`,
          );
        }
        // Report the general budget, which is the one clients usually care about.
        if (limiter === general) {
          reply.header('x-ratelimit-limit', result.max);
          reply.header('x-ratelimit-remaining', result.remaining);
          reply.header('x-ratelimit-reset', result.ttlInSeconds);
        }
      }
    },
  };
}
