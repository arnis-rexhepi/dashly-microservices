import { AppError, errorResponseSchema } from '@dashly/node-kit';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { LiveSession, type SessionDeps } from './session.js';

const PROTOCOL = `Live updates over a WebSocket. Through the gateway the path is \`/api/ws\`.

**Connect** with \`?token=<accessToken>\`. The token is checked once the socket opens; an
invalid or missing token closes it with code **4401**, and so does the token running out
while the socket is open. Get a fresh token and reconnect.

**Client to server** (JSON text frames, at most 4 KB, about 5 per second):
- \`{ "type": "subscribe", "topic": "order:<orderId>" }\`
- \`{ "type": "unsubscribe", "topic": "order:<orderId>" }\`
- \`{ "type": "ping" }\`

**Server to client**:
- \`{ "type": "subscribed", "topic": "order:<orderId>" }\`
- \`{ "type": "event", "topic": "order:<orderId>", "event": { "id", "type", "occurredAt", "data" } }\`
- \`{ "type": "error", "code": "forbidden", "message": "…", "topic": "…" }\` with codes
  \`invalid_message\`, \`invalid_topic\`, \`forbidden\`, \`not_found\`, \`too_many_topics\`,
  \`rate_limited\`, \`internal_error\`
- \`{ "type": "pong" }\`

**Topics and who may listen**:
- \`order:<orderId>\`: the customer, the restaurant's owner, the assigned courier, admins
- \`restaurant:<restaurantId>\`: its owner, admins
- \`courier:<userId>\`: that courier, admins
- \`user:<userId>\`: that user, admins
- \`admin\`: admins (every event; courier positions at most once per courier every 2 s)

On connect each user is subscribed to \`user:<id>\`; couriers also to \`courier:<id>\`,
restaurant owners to each \`restaurant:<id>\` they own, admins to \`admin\`. A socket may
hold 50 topics. The server pings every 30 s and drops sockets that do not answer.`;

/** Registers `GET /ws`, the live updates WebSocket. */
export function liveRoutes(
  app: FastifyInstance,
  deps: SessionDeps & { heartbeatMs: number },
): Promise<void> {
  const { hub, heartbeatMs } = deps;

  // One timer for all sockets: drop the dead ones, ping the rest.
  const heartbeat = setInterval(() => hub.sweep(), heartbeatMs);
  heartbeat.unref();
  app.addHook('onClose', (_instance, done) => {
    clearInterval(heartbeat);
    done();
  });

  // Declared with `wsHandler` rather than `websocket: true`: that keeps the route in the
  // OpenAPI document and lets a plain HTTP request get a clear 426 answer.
  app.withTypeProvider<ZodTypeProvider>().route({
    method: 'GET',
    url: '/ws',
    schema: {
      summary: 'Live updates (WebSocket)',
      description: PROTOCOL,
      tags: ['live'],
      querystring: z.object({
        token: z.string().max(4096).optional().describe('Access token from the auth service'),
      }),
      response: {
        101: z.null().describe('Switching to the WebSocket protocol'),
        426: errorResponseSchema.describe('Not a WebSocket upgrade request'),
      },
    },
    handler: () => {
      throw new AppError(
        426,
        'upgrade_required',
        'Connect to this endpoint with a WebSocket client.',
      );
    },
    wsHandler: (socket, request) => {
      new LiveSession(socket, request.query.token, deps);
    },
  });
  return Promise.resolve();
}
