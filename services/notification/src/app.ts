import fastifySwagger from '@fastify/swagger';
import fastifyWebsocket from '@fastify/websocket';
import {
  createServer,
  type AccessTokenVerifier,
  type HealthCheck,
  type Logger,
} from '@dashly/node-kit';
import type { FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import type { Hub } from './live/hub.js';
import { CloseCode } from './live/protocol.js';
import { liveRoutes } from './live/route.js';
import { DEFAULT_SESSION_LIMITS, type SessionLimits } from './live/session.js';
import type { AccessDirectory } from './projections/repository.js';

/** Largest frame a client may send; subscribe messages are tiny. */
const MAX_FRAME_BYTES = 4 * 1024;

export interface AppDeps {
  version: string;
  logger: Logger;
  hub: Hub;
  verifier: Pick<AccessTokenVerifier, 'verify'>;
  directory: AccessDirectory;
  checks?: Record<string, HealthCheck>;
  sessionLimits?: Partial<SessionLimits>;
  heartbeatMs?: number;
}

/**
 * Builds the HTTP app: shared health, metrics and error handling from node-kit,
 * the WebSocket endpoint and the OpenAPI document. Kept apart from main.ts so tests
 * can build it with fakes.
 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = createServer({
    service: 'notification',
    version: deps.version,
    logger: deps.logger,
    ...(deps.checks ? { checks: deps.checks } : {}),
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(fastifySwagger, {
    openapi: {
      info: {
        title: 'Dashly notification service',
        description:
          'Live order, restaurant and courier updates over a WebSocket, and transactional emails.',
        version: deps.version,
      },
      tags: [{ name: 'live', description: 'Real-time updates' }],
    },
    transform: jsonSchemaTransform,
  });

  await app.register(fastifyWebsocket, {
    options: { maxPayload: MAX_FRAME_BYTES },
    // Say goodbye properly on shutdown so browsers reconnect to another replica at once.
    preClose(done) {
      const server = this.websocketServer;
      for (const client of server.clients) client.close(CloseCode.goingAway, 'server restarting');
      // Browsers answer the close at once; a dead client must not hold up the shutdown.
      const force = setTimeout(() => {
        for (const client of server.clients) client.terminate();
      }, 1_000);
      server.close(() => {
        clearTimeout(force);
        done();
      });
    },
  });

  await app.register(liveRoutes, {
    hub: deps.hub,
    verifier: deps.verifier,
    directory: deps.directory,
    logger: deps.logger,
    limits: { ...DEFAULT_SESSION_LIMITS, ...deps.sessionLimits },
    heartbeatMs: deps.heartbeatMs ?? 30_000,
  });

  app.get('/openapi.json', { schema: { hide: true } }, () => app.swagger());
  return app;
}
