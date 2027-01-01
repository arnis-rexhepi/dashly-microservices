import fastify, { type FastifyInstance } from 'fastify';
import type { AddressInfo } from 'node:net';

/** What a fake upstream saw of one request. */
export interface SeenRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

/** A small HTTP server standing in for one service. */
export interface FakeUpstream {
  url: string;
  seen: SeenRequest[];
  app: FastifyInstance;
  close(): Promise<void>;
}

/**
 * Starts a fake service on a free port. It answers every path with what it
 * received, sets a cookie, and serves `/health/ready` and `/openapi.json` like a
 * real service. `setup` can add or override routes.
 */
export async function startUpstream(
  name: string,
  setup?: (app: FastifyInstance) => void,
): Promise<FakeUpstream> {
  const app = fastify();
  const seen: SeenRequest[] = [];
  setup?.(app);

  if (!app.hasRoute({ method: 'GET', url: '/health/ready' })) {
    app.get('/health/ready', () =>
      Promise.resolve({
        status: 'up',
        service: name,
        version: '1.2.3',
        checks: { database: { status: 'up', latencyMs: 2 } },
      }),
    );
  }
  app.get('/openapi.json', () =>
    Promise.resolve({
      openapi: '3.1.0',
      info: { title: name, version: '1' },
      servers: [{ url: 'http://internal' }],
      paths: {},
    }),
  );
  app.route({
    method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    url: '/*',
    handler: async (request, reply) => {
      seen.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: request.body,
      });
      void reply.header('set-cookie', 'from=upstream; Path=/').header('server', 'fake-upstream');
      return { service: name, url: request.url };
    },
  });

  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen, app, close: () => app.close() };
}

/** A URL where nothing listens, to play a service that is down. */
export const DEAD_URL = 'http://127.0.0.1:1';
