import type { FastifyRateLimitStore, FastifyRateLimitStoreCtor } from '@fastify/rate-limit';
import type { Redis } from 'ioredis';

/**
 * Counts one request in a fixed window: the first hit creates the counter with
 * the window as its expiry, later hits only increment it. One script keeps the
 * increment and the expiry atomic, so a crash between them cannot leave a
 * counter that never expires. Returns the count and the time left in ms.
 */
const COUNT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

/**
 * A Redis store for @fastify/rate-limit that uses our keys as they are.
 *
 * The plugin's built-in Redis store adds the route's method and URL to every key,
 * which breaks for limiters made with `createRateLimit` (they have no route) and
 * would split one user's budget across routes. Our key generators already say
 * exactly what is counted (`user:<id>`, `ip:<address>`, `signin:<address>`).
 */
export function redisRateLimitStore(redis: Redis, prefix: string): FastifyRateLimitStoreCtor {
  // A defined command runs the script by its hash (EVALSHA) and reloads it by itself if Redis forgot it.
  const command = 'gatewayRateLimitCount';
  if (!(command in redis)) redis.defineCommand(command, { numberOfKeys: 1, lua: COUNT_SCRIPT });
  const count = (
    redis as unknown as Record<string, (key: string, windowMs: number) => Promise<[number, number]>>
  )[command]!;

  return class RedisRateLimitStore implements FastifyRateLimitStore {
    incr(
      key: string,
      callback: (error: Error | null, result?: { current: number; ttl: number }) => void,
      timeWindow: number,
    ): void {
      count.call(redis, `${prefix}${key}`, timeWindow).then(
        ([current, ttl]) => callback(null, { current, ttl }),
        (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))),
      );
    }

    child(): FastifyRateLimitStore {
      return this;
    }
  };
}
