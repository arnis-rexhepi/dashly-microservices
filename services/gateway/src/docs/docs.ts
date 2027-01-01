import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { AppError, BEARER_AUTH_SCHEME } from '@dashly/node-kit';
import type { FastifyInstance } from 'fastify';
import { SERVICE_NAMES, type ServiceName, type ServiceUrls } from '../config.js';
import { DependencyError, getJson } from '../http-client.js';
import { serviceUnavailable } from '../proxy/errors.js';

const SPEC_TIMEOUT_MS = 3_000;
// Specs only change on deploy; a short cache keeps docs fast without going stale.
const SPEC_CACHE_MS = 60_000;

/**
 * Points a service's OpenAPI document at the gateway: the service serves
 * `/orders`, clients call `/api/orders`.
 */
function rewriteSpecForGateway(spec: Record<string, unknown>): Record<string, unknown> {
  return { ...spec, servers: [{ url: '/api', description: 'Dashly API gateway' }] };
}

function isServiceName(value: string): value is ServiceName {
  return (SERVICE_NAMES as readonly string[]).includes(value);
}

/**
 * Serves the API documentation:
 * - `/api/docs` — Swagger UI with a picker over every service's spec;
 * - `/api/docs/json` — the gateway's own endpoints;
 * - `/api/docs/specs/<service>.json` — each service's `/openapi.json`, served through the gateway.
 */
export async function registerDocs(
  app: FastifyInstance,
  options: { urls: ServiceUrls; version: string },
): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Dashly API gateway',
        description:
          'Gateway health and admin endpoints. Every other endpoint belongs to a service: pick it above.',
        version: options.version,
      },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: { bearerAuth: BEARER_AUTH_SCHEME },
      },
    },
    // Only routes with tags are documented, which leaves out every proxied route.
    hideUntagged: true,
  });

  // Swagger UI reads `urls.primaryName` as a flat key, which the plugin's types do not list.
  const uiConfig = {
    urls: [
      { url: '/api/docs/json', name: 'gateway' },
      ...SERVICE_NAMES.map((name) => ({ url: `/api/docs/specs/${name}.json`, name })),
    ],
    'urls.primaryName': 'gateway',
    docExpansion: 'list' as const,
    deepLinking: true,
  };
  await app.register(swaggerUi, { routePrefix: '/api/docs', staticCSP: true, uiConfig });

  const cache = new Map<ServiceName, { spec: Record<string, unknown>; expires: number }>();

  app.get<{ Params: { file: string } }>(
    '/api/docs/specs/:file',
    { schema: { hide: true } },
    async (request) => {
      const match = /^([a-z]+)\.json$/.exec(request.params.file);
      const service = match?.[1];
      if (!service || !isServiceName(service)) throw AppError.notFound('Specification');

      const cached = cache.get(service);
      if (cached && cached.expires > Date.now()) return cached.spec;

      try {
        const { status, body } = await getJson(`${options.urls[service]}/openapi.json`, {
          timeoutMs: SPEC_TIMEOUT_MS,
        });
        if (status !== 200 || typeof body !== 'object' || body === null)
          throw new DependencyError(`answered ${status}`);
        const spec = rewriteSpecForGateway(body as Record<string, unknown>);
        cache.set(service, { spec, expires: Date.now() + SPEC_CACHE_MS });
        return spec;
      } catch (err) {
        request.log.warn({ err, upstream: service }, 'could not load openapi document');
        throw serviceUnavailable(service);
      }
    },
  );

  app.get('/openapi.json', { schema: { hide: true } }, () => Promise.resolve(app.swagger()));
}
