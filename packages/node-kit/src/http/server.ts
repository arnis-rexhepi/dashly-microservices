import { randomUUID } from 'node:crypto';
import { trace } from '@opentelemetry/api';
import fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyError,
  type FastifyInstance,
  type FastifyRequest,
  type FastifySchema,
  type FastifyServerOptions,
} from 'fastify';
import type { Logger } from 'pino';
import { httpDuration, registry } from '../metrics.js';
import { AppError, type ErrorBody } from './errors.js';

/** A dependency check for /health/ready. Throw or reject when the dependency is down. */
export type HealthCheck = () => Promise<void>;

export interface CreateServerOptions {
  service: string;
  version: string;
  logger: Logger;
  /** Checks reported by /health/ready. */
  checks?: Record<string, HealthCheck>;
  /** Serve /metrics on this app. The gateway turns this off to keep metrics private. */
  exposeMetrics?: boolean;
  /** Extra Fastify options. */
  fastifyOptions?: Pick<FastifyServerOptions, 'trustProxy' | 'bodyLimit' | 'routerOptions'>;
}

const REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;
const PROBES = new Set(['/health/live', '/health/ready', '/metrics']);

// Keeps internal endpoints out of the generated OpenAPI docs (read by @fastify/swagger).
const HIDDEN = { hide: true } as FastifySchema;

/**
 * Creates a Fastify app with the behaviour every service shares: request ids,
 * JSON errors in one shape, request metrics, health checks and quiet probe logs.
 */
export function createServer(opts: CreateServerOptions): FastifyInstance {
  // Typed as Fastify's logger interface so the app keeps Fastify's default generics.
  const loggerInstance: FastifyBaseLogger = opts.logger;
  const app = fastify({
    ...opts.fastifyOptions,
    loggerInstance,
    // Fastify's own per-request lines are replaced by the single summary line below.
    // Same field name for the request id as the Go and Python services use.
    logController: new LogController({
      disableRequestLogging: true,
      requestIdLogLabel: 'request_id',
    }),
    requestIdHeader: false,
    // Keep the caller's X-Request-ID (set by the gateway) so one id follows the
    // request through every service; otherwise create one.
    genReqId: (req) => {
      const header = req.headers['x-request-id'];
      return typeof header === 'string' && REQUEST_ID.test(header) ? header : randomUUID();
    },
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    // The HTTP instrumentation only knows the method; name the span after the
    // route (for example "POST /orders/:id/cancel") so traces read well in Jaeger.
    const route = request.routeOptions.url;
    if (route) {
      trace
        .getActiveSpan()
        ?.updateName(`${request.method} ${route}`)
        .setAttribute('http.route', route);
    }
  });

  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url ?? 'unmatched';
    httpDuration
      .labels(request.method, route, String(reply.statusCode))
      .observe(reply.elapsedTime / 1000);
    if (!PROBES.has(request.url)) {
      request.log.info(
        {
          method: request.method,
          route,
          status: reply.statusCode,
          durationMs: Math.round(reply.elapsedTime),
        },
        'request',
      );
    }
  });

  app.setNotFoundHandler((request, reply) => {
    void reply.code(404).send(errorBody(request, 'not_found', 'This endpoint does not exist.'));
  });

  app.setErrorHandler((err, request, reply) => {
    const { statusCode, body } = toErrorResponse(err, request);
    return reply.code(statusCode).send(body);
  });

  registerHealth(app, opts);
  if (opts.exposeMetrics !== false) {
    app.get('/metrics', { schema: HIDDEN }, async (_request, reply) => {
      return reply.type(registry.contentType).send(await registry.metrics());
    });
  }
  return app;
}

function errorBody(
  request: FastifyRequest,
  code: string,
  message: string,
  fields?: Record<string, string>,
): ErrorBody {
  return { error: { code, message, ...(fields ? { fields } : {}), requestId: request.id } };
}

/** Stable codes for plain HTTP statuses, for errors that bring no code of their own. */
const STATUS_CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  409: 'conflict',
  411: 'length_required',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  422: 'validation_failed',
  429: 'rate_limited',
  503: 'service_unavailable',
};

/** The error code for an HTTP status; client errors without a known code become `bad_request`. */
export function errorCodeForStatus(status: number): string {
  return STATUS_CODES[status] ?? (status >= 500 ? 'internal_error' : 'bad_request');
}

/** An error answer: the HTTP status and the body in the shared error shape. */
export interface ErrorReply {
  statusCode: number;
  body: ErrorBody;
}

interface ValidationIssue {
  instancePath?: string;
  message?: string;
  params?: { issue?: { path?: (string | number)[] } };
}

/**
 * Turns anything a route threw into the shared error answer: AppErrors as they
 * are, schema validation failures as 422 with one message per field, and other
 * client errors (bad JSON, body too large...) with the code of their status.
 * Everything else is logged and hidden behind a generic 500, so internals never
 * reach the caller.
 */
export function toErrorResponse(err: unknown, request: FastifyRequest): ErrorReply {
  if (err instanceof AppError) {
    return {
      statusCode: err.statusCode,
      body: errorBody(request, err.code, err.message, err.fields),
    };
  }

  // Schema validation failures come from Zod or Ajv with a list of issues.
  const failure = err as Partial<FastifyError> & {
    validation?: ValidationIssue[];
    validationContext?: string;
  };
  if (Array.isArray(failure.validation)) {
    const fields: Record<string, string> = {};
    for (const issue of failure.validation) {
      const path =
        issue.params?.issue?.path?.join('.') ??
        issue.instancePath?.replace(/^\//, '').replaceAll('/', '.');
      fields[path || (failure.validationContext ?? 'body')] = issue.message ?? 'is invalid';
    }
    const { statusCode, code, message } = AppError.validation(fields);
    return { statusCode, body: errorBody(request, code, message, fields) };
  }

  const status = typeof failure.statusCode === 'number' ? failure.statusCode : 500;
  if (status >= 400 && status < 500) {
    return {
      statusCode: status,
      body: errorBody(request, errorCodeForStatus(status), failure.message ?? 'Bad request.'),
    };
  }

  request.log.error({ err }, 'request failed');
  return {
    statusCode: 500,
    body: errorBody(request, 'internal_error', 'Something went wrong on our side.'),
  };
}

interface CheckResult {
  status: 'up' | 'down';
  latencyMs: number;
  error?: string;
}

/** Adds /health/live (the process runs) and /health/ready (its dependencies answer). */
function registerHealth(app: FastifyInstance, opts: CreateServerOptions): void {
  app.get('/health/live', { schema: HIDDEN }, () => Promise.resolve({ status: 'up' }));

  app.get('/health/ready', { schema: HIDDEN }, async (_request, reply) => {
    const entries = await Promise.all(
      Object.entries(opts.checks ?? {}).map(
        async ([name, check]): Promise<[string, CheckResult]> => {
          const started = performance.now();
          try {
            await withTimeout(check(), 2000);
            return [name, { status: 'up', latencyMs: Math.round(performance.now() - started) }];
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return [
              name,
              {
                status: 'down',
                latencyMs: Math.round(performance.now() - started),
                error: message,
              },
            ];
          }
        },
      ),
    );
    const checks: Record<string, CheckResult> = Object.fromEntries(entries);
    const up = entries.every(([, result]) => result.status === 'up');
    return reply.code(up ? 200 : 503).send({
      status: up ? 'up' : 'down',
      service: opts.service,
      version: opts.version,
      checks,
    });
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** Anything that can be stopped, such as a Fastify or a Nest app. */
export interface Closable {
  close(): Promise<unknown>;
}

/**
 * Stops the app cleanly on SIGTERM/SIGINT: stop taking requests, run the given
 * cleanup (close consumers, flush traces), then exit.
 */
export function handleShutdown(app: Closable, logger: Logger, cleanup: () => Promise<void>): void {
  let closing = false;
  const stop = async (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down');
    try {
      await app.close();
      await cleanup();
    } catch (error) {
      logger.error({ err: error }, 'error during shutdown');
    }
    process.exit(0);
  };
  process.once('SIGTERM', () => void stop('SIGTERM'));
  process.once('SIGINT', () => void stop('SIGINT'));
}
