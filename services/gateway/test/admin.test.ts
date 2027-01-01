import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testApp } from './helpers/app.js';
import { startTokenFactory, type TokenFactory } from './helpers/tokens.js';
import { startUpstream, type FakeUpstream } from './helpers/upstream.js';

let tokens: TokenFactory;
let order: FakeUpstream;
let payment: FakeUpstream;
let management: FakeUpstream;
let prometheus: FakeUpstream;
const managementAuth: (string | undefined)[] = [];
const promQueries: string[] = [];

beforeAll(async () => {
  tokens = await startTokenFactory();
  order = await startUpstream('order');
  // A payment service that runs but has lost its broker.
  payment = await startUpstream('payment', (app) => {
    app.get('/health/ready', async (_request, reply) =>
      reply.code(503).send({
        status: 'down',
        service: 'payment',
        version: '2.0.0',
        checks: {
          database: { status: 'up', latencyMs: 1 },
          rabbitmq: { status: 'down', latencyMs: 2, error: 'closed' },
        },
      }),
    );
  });
  management = await startUpstream('rabbitmq', (app) => {
    app.get('/api/queues/:vhost', (request) => {
      managementAuth.push(request.headers.authorization);
      return Promise.resolve([
        {
          name: 'payment.events',
          messages_ready: 2,
          messages_unacknowledged: 1,
          consumers: 1,
          message_stats: { publish_details: { rate: 0.4 } },
        },
        { name: 'payment.events.dlq', messages_ready: 3, consumers: 0 },
        { name: 'amq.gen-abc', exclusive: true, auto_delete: true, consumers: 1 },
      ]);
    });
  });
  prometheus = await startUpstream('prometheus', (app) => {
    app.get<{ Querystring: { query: string } }>('/api/v1/query', (request) => {
      promQueries.push(request.query.query);
      const result = request.query.query.includes('dlq') ? [{ metric: {}, value: [1, '3'] }] : [];
      return Promise.resolve({ status: 'success', data: { resultType: 'vector', result } });
    });
  });
});

afterAll(async () => {
  await Promise.all([
    order.close(),
    payment.close(),
    management.close(),
    prometheus.close(),
    tokens.close(),
  ]);
});

const admin = () => ({
  authorization: `Bearer ${tokens.token({ role: 'admin', sub: 'admin-1' })}`,
});

describe('admin endpoints', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await testApp({
      env: {
        AUTH_JWKS_URL: tokens.jwksUrl,
        ORDER_URL: order.url,
        PAYMENT_URL: payment.url,
        RABBITMQ_MANAGEMENT_URL: management.url,
        RABBITMQ_USER: 'ops',
        RABBITMQ_PASSWORD: 'secret',
        PROMETHEUS_URL: prometheus.url,
      },
    });
  });
  afterAll(() => app.close());

  it('GET /api/admin/system reports each service and derives the infrastructure', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/system', headers: admin() });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      services: { name: string; status: string; version: string | null }[];
      infrastructure: Record<string, { status: string }>;
      checkedAt: string;
    }>();

    const byName = Object.fromEntries(body.services.map((s) => [s.name, s]));
    expect(Object.keys(byName)).toEqual([
      'gateway',
      'auth',
      'restaurant',
      'order',
      'payment',
      'delivery',
      'notification',
    ]);
    expect(byName.order).toMatchObject({ status: 'up', version: '1.2.3' });
    expect(byName.payment).toMatchObject({ status: 'degraded', version: '2.0.0' });
    expect(byName.auth).toMatchObject({ status: 'down', version: null });
    expect(body.infrastructure.postgres?.status).toBe('up');
    expect(body.infrastructure.rabbitmq?.status).toBe('down');
    // No Redis client in tests counts as reachable.
    expect(body.infrastructure.redis?.status).toBe('up');
    expect(Date.parse(body.checkedAt)).not.toBeNaN();
  });

  it('GET /api/admin/queues lists queues by kind from the management API', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/queues', headers: admin() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      {
        name: 'amq.gen-abc',
        kind: 'live',
        messagesReady: 0,
        messagesUnacked: 0,
        consumers: 1,
        publishRate: 0,
        deliverRate: 0,
      },
      {
        name: 'payment.events',
        kind: 'main',
        messagesReady: 2,
        messagesUnacked: 1,
        consumers: 1,
        publishRate: 0.4,
        deliverRate: 0,
      },
      {
        name: 'payment.events.dlq',
        kind: 'dlq',
        messagesReady: 3,
        messagesUnacked: 0,
        consumers: 0,
        publishRate: 0,
        deliverRate: 0,
      },
    ]);
    expect(managementAuth.at(-1)).toBe(`Basic ${Buffer.from('ops:secret').toString('base64')}`);
  });

  it('GET /api/admin/metrics asks Prometheus and fills what it knows', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/metrics', headers: admin() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      services: [],
      ordersLastHour: 0,
      dlqDepth: 3,
      outboxBacklog: 0,
    });
    expect(promQueries.some((q) => q.includes('histogram_quantile(0.95'))).toBe(true);
  });

  it('POST /api/admin/queues/:name/replay refuses queues that are not DLQs', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/queues/payment.events/replay',
      headers: admin(),
      payload: { limit: 5 },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: { code: 'validation_failed' } });
  });

  it('POST /api/admin/queues/:name/replay validates the limit', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/queues/payment.events.dlq/replay',
      headers: admin(),
      payload: { limit: 1000 },
    });
    expect(res.statusCode).toBe(422);
  });

  it('POST /api/admin/queues/:name/replay answers 503 when the broker is down', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/queues/payment.events.dlq/replay',
      headers: admin(),
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: { code: 'service_unavailable' } });
  });
});

describe('admin endpoints when their sources are down', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await testApp({ env: { AUTH_JWKS_URL: tokens.jwksUrl } });
  });
  afterAll(() => app.close());

  it('returns nulls instead of failing when Prometheus is unreachable', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/metrics', headers: admin() });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      services: null,
      ordersLastHour: null,
      compensationsLastHour: null,
      dlqDepth: null,
      outboxBacklog: null,
    });
  });

  it('answers 503 when the RabbitMQ management API is unreachable', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/queues', headers: admin() });
    expect(res.statusCode).toBe(503);
  });

  it('reports every service as down', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/system', headers: admin() });
    const body = res.json<{ services: { name: string; status: string }[] }>();
    expect(
      body.services.filter((s) => s.name !== 'gateway').every((s) => s.status === 'down'),
    ).toBe(true);
  });
});

describe('docs', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await testApp({ env: { AUTH_JWKS_URL: tokens.jwksUrl, ORDER_URL: order.url } });
  });
  afterAll(() => app.close());

  it('serves Swagger UI publicly', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/docs/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
  });

  it("serves a service's spec pointed at the gateway", async () => {
    const res = await app.inject({ method: 'GET', url: '/api/docs/specs/order.json' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ info: { title: 'order' }, servers: [{ url: '/api' }] });
  });

  it('documents the gateway endpoints and none of the proxied routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/docs/json' });
    const paths = Object.keys(res.json<{ paths: Record<string, unknown> }>().paths);
    expect(paths.sort()).toEqual([
      '/api/admin/metrics',
      '/api/admin/queues',
      '/api/admin/queues/{name}/replay',
      '/api/admin/system',
      '/api/health',
    ]);
  });

  it('answers 404 for unknown specs and 503 when the service is down', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/docs/specs/nope.json' })).statusCode).toBe(
      404,
    );
    const down = await app.inject({ method: 'GET', url: '/api/docs/specs/payment.json' });
    expect(down.statusCode).toBe(503);
    expect(down.json()).toMatchObject({ error: { code: 'service_unavailable' } });
  });
});
