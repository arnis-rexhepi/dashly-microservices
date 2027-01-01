import {
  AppError,
  bearerAuth,
  errorResponseJsonSchema,
  type AccessTokenVerifier,
} from '@dashly/node-kit';
import type { FastifyInstance } from 'fastify';
import { SERVICE_NAMES, type ServiceUrls } from '../config.js';
import { DependencyError, getJson } from '../http-client.js';
import { deriveInfrastructure, readinessToHealth, type ServiceHealth } from './health-summary.js';
import { MAX_REPLAY } from './dlq-replay.js';
import { buildMetricsSummary, type QueryResults } from './metrics-summary.js';
import { QUERIES, type PrometheusClient } from './prometheus.js';
import type { RabbitManagementClient } from './queues.js';
import {
  metricsResponse,
  queuesResponse,
  replayBody,
  replayParams,
  replayResponse,
  systemResponse,
} from './schemas.js';

/** What the admin endpoints need from the outside world. */
export interface AdminDeps {
  /** Checks the token again on each route, so a route stays safe even without the edge guard. */
  auth: Pick<AccessTokenVerifier, 'require'>;
  services: ServiceUrls;
  version: string;
  /** Resolves when the gateway's Redis answers. */
  pingRedis: () => Promise<void>;
  rabbit: RabbitManagementClient;
  prometheus: PrometheusClient;
  replay: (dlq: string, limit: number) => Promise<{ replayed: number }>;
}

const HEALTH_TIMEOUT_MS = 2_000;

const errors = { '4xx': errorResponseJsonSchema, '5xx': errorResponseJsonSchema };

/** Registers the gateway's own admin endpoints under `/api/admin`. */
export function registerAdminRoutes(app: FastifyInstance, deps: AdminDeps): void {
  const common = {
    preHandler: deps.auth.require('admin'),
    schema: { tags: ['Admin'], security: bearerAuth },
  };

  app.get(
    '/api/admin/system',
    {
      ...common,
      schema: {
        ...common.schema,
        summary: 'Health of every service and of Postgres, RabbitMQ and Redis',
        response: { 200: systemResponse, ...errors },
      },
    },
    async () => {
      const [redis, ...upstreams] = await Promise.all([
        timed(deps.pingRedis).then((r) => ({
          ...r,
          status: r.ok ? ('up' as const) : ('down' as const),
        })),
        ...SERVICE_NAMES.map((name) => probeService(name, deps.services[name])),
      ]);
      const gateway: ServiceHealth = {
        name: 'gateway',
        status: redis.status === 'up' ? 'up' : 'degraded',
        latencyMs: 0,
        version: deps.version,
        checks: { redis: { status: redis.status, latencyMs: redis.latencyMs } },
      };
      return {
        services: [gateway, ...upstreams],
        infrastructure: deriveInfrastructure(upstreams, redis.status),
        checkedAt: new Date().toISOString(),
      };
    },
  );

  app.get(
    '/api/admin/queues',
    {
      ...common,
      schema: {
        ...common.schema,
        summary: 'Depth, rates and consumers of every RabbitMQ queue',
        response: { 200: queuesResponse, ...errors },
      },
    },
    async (request) => {
      try {
        return await deps.rabbit.listQueues();
      } catch (err) {
        request.log.warn({ err }, 'rabbitmq management api unavailable');
        throw AppError.unavailable(
          'Queue statistics are not available right now. Please try again in a moment.',
        );
      }
    },
  );

  app.post<{ Params: { name: string }; Body: { limit?: number } | undefined }>(
    '/api/admin/queues/:name/replay',
    {
      ...common,
      // The body is optional; an empty one means "the default limit".
      preValidation: (request, _reply, done) => {
        request.body ??= {};
        done();
      },
      schema: {
        ...common.schema,
        summary: 'Move messages from a dead-letter queue back into its work queue',
        params: replayParams,
        body: replayBody,
        response: { 200: replayResponse, ...errors },
      },
    },
    async (request) => deps.replay(request.params.name, request.body?.limit ?? MAX_REPLAY),
  );

  app.get(
    '/api/admin/metrics',
    {
      ...common,
      schema: {
        ...common.schema,
        summary: 'Traffic, latency, errors and saga numbers from Prometheus',
        response: { 200: metricsResponse, ...errors },
      },
    },
    async (request) => {
      const names = Object.keys(QUERIES) as (keyof typeof QUERIES)[];
      const answers = await Promise.all(
        names.map((name) =>
          deps.prometheus.query(QUERIES[name]).catch((err: unknown) => {
            request.log.warn({ err, query: name }, 'prometheus query failed');
            return null;
          }),
        ),
      );
      const results = Object.fromEntries(
        names.map((name, i) => [name, answers[i] ?? null]),
      ) as QueryResults;
      return buildMetricsSummary(results, new Date());
    },
  );
}

async function timed(fn: () => Promise<void>): Promise<{ ok: boolean; latencyMs: number }> {
  const started = performance.now();
  try {
    await fn();
    return { ok: true, latencyMs: Math.round(performance.now() - started) };
  } catch {
    return { ok: false, latencyMs: Math.round(performance.now() - started) };
  }
}

/** Calls a service's `/health/ready`; a service that does not answer in time is down. */
async function probeService(name: string, baseUrl: string): Promise<ServiceHealth> {
  const started = performance.now();
  try {
    const { status, body } = await getJson(`${baseUrl}/health/ready`, {
      timeoutMs: HEALTH_TIMEOUT_MS,
    });
    return readinessToHealth(
      name,
      { httpStatus: status, body },
      Math.round(performance.now() - started),
    );
  } catch (err) {
    if (!(err instanceof DependencyError)) throw err;
    return readinessToHealth(name, null, Math.round(performance.now() - started));
  }
}
