import { AppError, type AccessTokenVerifier } from '@dashly/node-kit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { authRejections } from '../metrics.js';
import {
  accessFor,
  isCredentialRoute,
  isPhotoUpload,
  isSuspiciousPath,
  isWebSocketPath,
  pathOf,
} from './access.js';
import type { RateLimiter } from './rate-limit.js';

/**
 * Reads the caller's access token: the `Authorization: Bearer` header, or for the
 * WebSocket endpoint `?token=`, because browsers cannot set headers on a socket.
 */
function readToken(request: FastifyRequest, path: string): string | undefined {
  const header = request.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length).trim() || undefined;
  if (isWebSocketPath(path)) {
    const token = new URLSearchParams(request.url.slice(path.length)).get('token');
    return token ?? undefined;
  }
  return undefined;
}

/**
 * The checks every API request passes before it reaches a route or an upstream,
 * in this order:
 * 1. refuse paths that try to escape their prefix;
 * 2. refuse bodies over the limit (proxied bodies are streamed, so Fastify's own
 *    limit does not see them); photo uploads get a bigger limit than JSON;
 * 3. identify the caller from the token, if any;
 * 4. count the request against the rate limits (per user, else per IP), so even
 *    rejected requests use up budget;
 * 5. require a valid token, and the admin role under `/api/admin`.
 */
export function registerEdgeGuard(
  app: FastifyInstance,
  options: {
    verifier: Pick<AccessTokenVerifier, 'verify'>;
    limiter: RateLimiter;
    bodyLimit: number;
    photoBodyLimit: number;
  },
): void {
  const { verifier, limiter, bodyLimit, photoBodyLimit } = options;

  app.addHook('onRequest', async (request, reply) => {
    // CORS preflights carry no credentials and are answered by @fastify/cors.
    if (request.method === 'OPTIONS') return;
    const path = pathOf(request.url);
    const access = accessFor(request.method, path);
    if (access === 'none') return;

    if (isSuspiciousPath(path))
      throw AppError.badRequest('invalid_path', 'This address is not valid.');
    checkBodySize(request, isPhotoUpload(request.method, path) ? photoBodyLimit : bodyLimit);

    let tokenError: AppError | undefined;
    const token = readToken(request, path);
    if (token) {
      try {
        request.user = await verifier.verify(token);
      } catch (err) {
        tokenError = err instanceof AppError ? err : AppError.unauthorized();
      }
    }

    await limiter.check(request, reply, { credentials: isCredentialRoute(request.method, path) });

    // A stale token on a public page is not an error: the page works signed out.
    if (access === 'public') return;
    if (!request.user) {
      authRejections.inc({ reason: tokenError ? 'invalid_token' : 'missing_token' });
      throw tokenError ?? AppError.unauthorized();
    }
    if (access === 'admin' && request.user.role !== 'admin') {
      authRejections.inc({ reason: 'forbidden' });
      throw AppError.forbidden();
    }
  });
}

function checkBodySize(request: FastifyRequest, bodyLimit: number): void {
  const length = request.headers['content-length'];
  if (length !== undefined) {
    if (Number(length) > bodyLimit) {
      throw new AppError(
        413,
        'payload_too_large',
        `The request body is larger than ${bodyLimit} bytes.`,
      );
    }
    return;
  }
  // Without a length the size is only known after streaming it upstream.
  if (request.headers['transfer-encoding'] !== undefined) {
    throw new AppError(
      411,
      'length_required',
      'Send the request body with a Content-Length header.',
    );
  }
}
