import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testApp } from './helpers/app.js';
import { startTokenFactory, type TokenFactory } from './helpers/tokens.js';
import { startUpstream, type FakeUpstream } from './helpers/upstream.js';

let tokens: TokenFactory;
let upstream: FakeUpstream;

beforeAll(async () => {
  tokens = await startTokenFactory();
  upstream = await startUpstream('any');
});

afterAll(async () => {
  await Promise.all([upstream.close(), tokens.close()]);
});

const env = () => ({
  AUTH_JWKS_URL: tokens.jwksUrl,
  AUTH_URL: upstream.url,
  ORDER_URL: upstream.url,
});

describe('rate limits (in-memory store)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await testApp({ env: env(), rateLimits: { perMinute: 3, credentialsPerMinute: 2 } });
  });
  afterAll(() => app.close());

  it('allows a few sign-in attempts per IP, then answers 429 with Retry-After', async () => {
    const login = () =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'a@b.c', password: 'x' },
        remoteAddress: '198.51.100.1',
      });

    expect((await login()).statusCode).toBe(200);
    expect((await login()).statusCode).toBe(200);
    const limited = await login();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: { code: 'rate_limited' } });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);

    // Another IP has its own budget.
    const other = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {},
      remoteAddress: '198.51.100.2',
    });
    expect(other.statusCode).toBe(200);
  });

  it('counts signed-in users by user id, whatever their IP', async () => {
    const headers = { authorization: `Bearer ${tokens.token({ sub: 'busy-user' })}` };
    const call = (ip: string) =>
      app.inject({ method: 'GET', url: '/api/orders', headers, remoteAddress: ip });

    expect((await call('192.0.2.1')).headers['x-ratelimit-remaining']).toBe('2');
    expect((await call('192.0.2.2')).statusCode).toBe(200);
    expect((await call('192.0.2.3')).statusCode).toBe(200);
    expect((await call('192.0.2.4')).statusCode).toBe(429);

    const someoneElse = { authorization: `Bearer ${tokens.token({ sub: 'calm-user' })}` };
    const res = await app.inject({
      method: 'GET',
      url: '/api/orders',
      headers: someoneElse,
      remoteAddress: '192.0.2.4',
    });
    expect(res.statusCode).toBe(200);
  });

  it('does not limit health probes', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect(
        (await app.inject({ method: 'GET', url: '/health/live', remoteAddress: '192.0.2.99' }))
          .statusCode,
      ).toBe(200);
    }
  });
});

describe('rate limits when Redis is down', () => {
  let app: FastifyInstance;
  let redis: Redis;

  beforeAll(async () => {
    // Nothing listens on port 1, so every command fails at once.
    redis = new Redis('redis://127.0.0.1:1', {
      enableOfflineQueue: false,
      lazyConnect: true,
      maxRetriesPerRequest: 0,
    });
    redis.on('error', () => undefined);
    app = await testApp({
      env: env(),
      redis,
      rateLimits: { perMinute: 1, credentialsPerMinute: 1 },
    });
  });
  afterAll(async () => {
    await app.close();
    redis.disconnect();
  });

  it('lets requests through instead of failing', async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: {} });
      expect(res.statusCode).toBe(200);
    }
  });
});

describe.skipIf(!process.env.REDIS_URL)('rate limits on a real Redis', () => {
  let app: FastifyInstance;
  let redis: Redis;

  beforeAll(async () => {
    redis = new Redis(process.env.REDIS_URL ?? '', {
      enableOfflineQueue: true,
      maxRetriesPerRequest: 1,
    });
    app = await testApp({
      env: env(),
      redis,
      rateLimits: { perMinute: 100, credentialsPerMinute: 2 },
    });
  });
  afterAll(async () => {
    await app.close();
    redis.disconnect();
  });

  it('shares the count through Redis and expires it with the window', async () => {
    // A random documentation address keeps runs independent; the keys expire after a minute.
    const ip = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;
    await redis.del(`gateway:ratelimit:signin:${ip}`);
    const login = () =>
      app.inject({ method: 'POST', url: '/api/auth/login', payload: {}, remoteAddress: ip });

    expect((await login()).statusCode).toBe(200);
    expect((await login()).statusCode).toBe(200);
    expect((await login()).statusCode).toBe(429);
    expect(await redis.pttl(`gateway:ratelimit:signin:${ip}`)).toBeGreaterThan(0);
    await redis.del(`gateway:ratelimit:signin:${ip}`, `gateway:ratelimit:ip:${ip}`);
  });
});
