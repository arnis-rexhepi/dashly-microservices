import httpProxy, { type FastifyHttpProxyOptions } from '@fastify/http-proxy';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ServiceUrls } from '../config.js';
import { upstreamFailures } from '../metrics.js';
import { serviceUnavailable } from './errors.js';
import { clientResponseHeaders, upstreamRequestHeaders } from './headers.js';
import { PROXY_ROUTES, type ProxyRoute } from './routes.js';

/** How long the gateway waits for upstreams before answering 503. */
export interface ProxyTimeouts {
  connectMs: number;
  responseMs: number;
}

export const DEFAULT_PROXY_TIMEOUTS: ProxyTimeouts = { connectMs: 3_000, responseMs: 10_000 };

/** Forwards every route of the route table to its upstream service. */
export async function registerProxies(
  app: FastifyInstance,
  options: { urls: ServiceUrls; timeouts?: ProxyTimeouts },
): Promise<void> {
  const timeouts = options.timeouts ?? DEFAULT_PROXY_TIMEOUTS;
  for (const route of PROXY_ROUTES) {
    await registerProxy(app, route, options.urls[route.service], timeouts);
  }
}

async function registerProxy(
  app: FastifyInstance,
  route: ProxyRoute,
  upstream: string,
  timeouts: ProxyTimeouts,
): Promise<void> {
  const { service } = route;
  const replyOptions: NonNullable<FastifyHttpProxyOptions['replyOptions']> = {
    rewriteRequestHeaders: (request, headers) =>
      upstreamRequestHeaders(headers, {
        service,
        requestId: request.id,
        clientIp: request.ip,
        protocol: request.protocol,
        host: request.host,
      }),
    rewriteHeaders: (headers, request) =>
      clientResponseHeaders(headers, { service, requestId: request?.id ?? '' }),
    // Connection refused, timeouts and resets all mean the same thing to a
    // client: the service is not there right now. Never leak the cause.
    onError: (reply, { error }) => {
      reply.request.log.warn({ err: error, upstream: service }, 'upstream request failed');
      upstreamFailures.inc({ service });
      void reply.send(serviceUnavailable(service));
    },
  };
  const common = {
    upstream,
    prefix: route.prefix,
    rewritePrefix: route.target,
    // node-kit already logs one line per request; the proxy's own lines would double it.
    disableRequestLogging: true,
    undici: {
      connect: { timeout: timeouts.connectMs },
      headersTimeout: timeouts.responseMs,
      bodyTimeout: timeouts.responseMs,
    },
    // By default a GET answered with 503 is retried up to 10 times, which would
    // turn one slow dependency into a storm of requests. Pass the 503 on instead.
    maxRetriesOn503: 0,
    replyOptions,
  };

  if (route.websocket) {
    const wsClientOptions = {
      handshakeTimeout: timeouts.connectMs,
      // Replaces the default, which would forward the browser's cookies.
      rewriteRequestHeaders: (headers: Record<string, string>, request: FastifyRequest) => ({
        ...headers,
        'x-request-id': request.id,
      }),
    };
    await app.register(httpProxy, {
      ...common,
      websocket: true,
      httpMethods: ['GET'],
      wsClientOptions,
    });
    return;
  }
  await app.register(httpProxy, common);
}
