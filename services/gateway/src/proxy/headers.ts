import type { IncomingHttpHeaders } from 'node:http';
import type { ServiceName } from '../config.js';

/** Headers that only describe one connection and must not travel past a proxy (RFC 9110 7.6.1). */
const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
];

/** Response headers that only tell an attacker which software runs behind the gateway. */
const REVEALING = ['server', 'x-powered-by'];

/** Only the auth service works with cookies (the refresh token lives in one). */
const COOKIE_SERVICE: ServiceName = 'auth';

function withoutHopByHop(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const result: IncomingHttpHeaders = { ...headers };
  // Headers named in `Connection` are hop-by-hop too.
  const listed = typeof headers.connection === 'string' ? headers.connection.split(',') : [];
  for (const name of [...HOP_BY_HOP, ...listed.map((n) => n.trim().toLowerCase())]) {
    delete result[name];
  }
  return result;
}

/** What the gateway knows about the incoming request when it forwards it. */
export interface ForwardContext {
  service: ServiceName;
  requestId: string;
  clientIp: string;
  protocol: string;
  host: string;
}

/**
 * Headers sent to an upstream service: the client's headers (including
 * `Authorization`, which every service verifies again) minus hop-by-hop headers,
 * cookies only for the auth service, our request id, and `X-Forwarded-*` set by
 * the gateway itself so a client cannot spoof them.
 */
export function upstreamRequestHeaders(
  headers: IncomingHttpHeaders,
  ctx: ForwardContext,
): IncomingHttpHeaders {
  const result = withoutHopByHop(headers);
  if (ctx.service !== COOKIE_SERVICE) delete result.cookie;
  delete result['x-forwarded-for'];
  delete result['x-forwarded-proto'];
  delete result['x-forwarded-host'];
  delete result.forwarded;

  result['x-request-id'] = ctx.requestId;
  result['x-forwarded-for'] = ctx.clientIp;
  result['x-forwarded-proto'] = ctx.protocol;
  result['x-forwarded-host'] = ctx.host;
  return result;
}

/**
 * Headers sent back to the client: the upstream's headers minus hop-by-hop and
 * software banners, cookies only from the auth service, and the gateway's
 * request id so the client always sees the id that is in every log line.
 */
export function clientResponseHeaders(
  headers: IncomingHttpHeaders,
  ctx: Pick<ForwardContext, 'service' | 'requestId'>,
): IncomingHttpHeaders {
  const result = withoutHopByHop(headers);
  for (const name of REVEALING) delete result[name];
  if (ctx.service !== COOKIE_SERVICE) delete result['set-cookie'];
  result['x-request-id'] = ctx.requestId;
  return result;
}
