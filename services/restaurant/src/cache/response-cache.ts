import type { Logger } from '@dashly/node-kit';
import type { Redis } from 'ioredis';
import { cacheLookups } from '../metrics.js';

const PREFIX = 'restaurant:cache';
const VERSION_KEY = `${PREFIX}:version`;

/** Caches the public restaurant responses for a few seconds. */
export interface ResponseCache {
  /** Returns the cached value for `key`, or loads, stores and returns it. */
  getOrLoad<T>(key: string, load: () => Promise<T>): Promise<T>;
  /** Makes every cached response stale, after a restaurant or menu changed. */
  invalidateAll(): Promise<void>;
}

/**
 * Redis-backed cache with versioned keys: every key includes a version number, and
 * a change bumps the version instead of hunting down the keys it affects. Old keys
 * simply expire. The cache is an optimisation only, so any Redis problem falls
 * back to the database instead of failing the request.
 */
export class RedisResponseCache implements ResponseCache {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds: number,
    private readonly logger: Logger,
  ) {}

  async getOrLoad<T>(key: string, load: () => Promise<T>): Promise<T> {
    let fullKey: string | undefined;
    try {
      const version = (await this.redis.get(VERSION_KEY)) ?? '0';
      fullKey = `${PREFIX}:v${version}:${key}`;
      const cached = await this.redis.get(fullKey);
      if (cached !== null) {
        cacheLookups.inc({ result: 'hit' });
        return JSON.parse(cached) as T;
      }
      cacheLookups.inc({ result: 'miss' });
    } catch (err) {
      cacheLookups.inc({ result: 'error' });
      this.logger.warn({ err }, 'cache read failed, using the database');
      return load();
    }

    const value = await load();
    this.redis.set(fullKey, JSON.stringify(value), 'EX', this.ttlSeconds).catch((err: unknown) => {
      this.logger.warn({ err }, 'cache write failed');
    });
    return value;
  }

  async invalidateAll(): Promise<void> {
    try {
      await this.redis.incr(VERSION_KEY);
    } catch (err) {
      // Entries expire on their own within the TTL, so a missed bump is short-lived.
      this.logger.warn({ err }, 'cache invalidation failed');
    }
  }
}

/** A cache that never stores anything; used in tests. */
export class NoopResponseCache implements ResponseCache {
  getOrLoad<T>(_key: string, load: () => Promise<T>): Promise<T> {
    return load();
  }
  invalidateAll(): Promise<void> {
    return Promise.resolve();
  }
}
