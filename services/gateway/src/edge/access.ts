import { PHOTO_UPLOAD_ROUTES } from '@dashly/contracts';

/**
 * Who may call a path at the edge:
 * - `none`: not an API path (health probes, docs JSON...); the edge does nothing.
 * - `public`: anyone, signed in or not.
 * - `signed-in`: any valid access token.
 * - `admin`: a valid access token with the `admin` role.
 */
export type Access = 'none' | 'public' | 'signed-in' | 'admin';

/** Requests that only count against the strict per-IP sign-in limit. */
const CREDENTIAL_ROUTES = new Set(['/api/auth/login', '/api/auth/register']);

/** Requests that are public whatever the caller sends, by exact method and path. */
const PUBLIC_EXACT = new Set([
  'POST /api/auth/register',
  'POST /api/auth/login',
  'POST /api/auth/refresh',
  'POST /api/auth/logout',
  'POST /api/payments/webhooks/stripe',
  'GET /api/health',
]);

/** Public read-only areas: the path itself and everything below it. */
const PUBLIC_READ_PREFIXES = ['/api/restaurants', '/api/media', '/api/docs'];

/**
 * Photo uploads, the only requests allowed a body bigger than the JSON limit: the
 * restaurant service's upload routes under `/api`, with `:id` matching one segment.
 */
const PHOTO_UPLOADS = PHOTO_UPLOAD_ROUTES.map(
  (route) => new RegExp(`^/api${route.replace(/:[^/]+/g, '[^/]+')}$`),
);

/** Returns the path of a URL without its query string. */
export function pathOf(url: string): string {
  const queryAt = url.indexOf('?');
  return queryAt === -1 ? url : url.slice(0, queryAt);
}

function isUnder(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** Decides who may call `method path`. HEAD is treated like GET. */
export function accessFor(method: string, path: string): Access {
  if (!isUnder(path, '/api')) return 'none';
  const verb = method === 'HEAD' ? 'GET' : method;

  if (PUBLIC_EXACT.has(`${verb} ${path}`)) return 'public';
  if (verb === 'GET' && PUBLIC_READ_PREFIXES.some((prefix) => isUnder(path, prefix)))
    return 'public';
  if (isUnder(path, '/api/admin')) return 'admin';
  return 'signed-in';
}

/** True for the sign-in and sign-up endpoints, which get a much lower rate limit. */
export function isCredentialRoute(method: string, path: string): boolean {
  return method === 'POST' && CREDENTIAL_ROUTES.has(path);
}

/** True for the routes that take a raw photo as the body. */
export function isPhotoUpload(method: string, path: string): boolean {
  return method === 'POST' && PHOTO_UPLOADS.some((route) => route.test(path));
}

/** True for the WebSocket endpoint, which takes its token from `?token=`. */
export function isWebSocketPath(path: string): boolean {
  return path === '/api/ws';
}

/**
 * True when a path tries to climb out of its prefix or hide separators
 * (`..`, `.`, encoded slashes, backslashes). Such paths are refused before any
 * access decision, so `/api/restaurants/../admin/orders` can never be treated
 * as a public restaurant read.
 */
export function isSuspiciousPath(path: string): boolean {
  if (path.includes('\\') || /%(2e|2f|5c|00)/i.test(path)) return true;
  return path.split('/').some((segment) => segment === '.' || segment === '..');
}
