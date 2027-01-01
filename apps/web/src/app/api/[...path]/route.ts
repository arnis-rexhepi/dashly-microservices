import type { NextRequest } from 'next/server';
import { sessionHintFor } from '@/lib/auth/session-hint';
import { isPhotoUpload } from '@/lib/api/photo-upload';
import { gatewayUrl } from '@/lib/config/runtime';

/**
 * Forwards every `/api/*` call from the browser to the API gateway.
 * Going through the web app's own origin keeps the refresh cookie first-party
 * and avoids CORS, and the gateway address is read at runtime.
 */
export const dynamic = 'force-dynamic';

// Headers that describe one network hop and must not be copied to the next one.
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
  // Node's fetch decompresses bodies itself, so the encoding header would be wrong downstream.
  'accept-encoding',
  'content-encoding',
]);

const MAX_BODY_BYTES = 1024 * 1024;
/** Photo uploads are the one place a larger body is expected. */
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

type RouteContext = { params: Promise<{ path: string[] }> };

/** Answers in the shared error shape, for failures that happen before the gateway. */
function errorResponse(status: number, code: string, message: string, requestId: string) {
  return Response.json(
    { error: { code, message, requestId } },
    { status, headers: { 'x-request-id': requestId, 'cache-control': 'no-store' } },
  );
}

/**
 * The visitor's IP. Behind a reverse proxy it is the first entry of the
 * incoming X-Forwarded-For; otherwise the address the web server sees.
 */
function clientAddress(request: NextRequest): string | null {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip') || null;
}

async function forward(request: NextRequest, { params }: RouteContext): Promise<Response> {
  const { path } = await params;
  const target = new URL(`${gatewayUrl()}/api/${path.map(encodeURIComponent).join('/')}`);
  target.search = request.nextUrl.search;

  const requestId = request.headers.get('x-request-id') ?? crypto.randomUUID();
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key)) headers.set(key, value);
  });
  headers.set('x-request-id', requestId);
  headers.set('x-forwarded-host', request.headers.get('host') ?? request.nextUrl.host);
  headers.set('x-forwarded-proto', request.nextUrl.protocol.replace(':', ''));
  // The gateway rate-limits signed-out visitors per IP, so pass on the visitor's address.
  const clientIp = clientAddress(request);
  if (clientIp) headers.set('x-forwarded-for', clientIp);

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  let body: ArrayBuffer | undefined;
  if (hasBody) {
    // The gateway needs a Content-Length and caps body sizes, so buffer instead of streaming.
    const limit = isPhotoUpload(request.method, path) ? MAX_PHOTO_BYTES : MAX_BODY_BYTES;
    if (Number(request.headers.get('content-length') ?? 0) > limit) {
      return errorResponse(413, 'payload_too_large', 'That request is too large.', requestId);
    }
    body = await request.arrayBuffer();
    if (body.byteLength > limit) {
      return errorResponse(413, 'payload_too_large', 'That request is too large.', requestId);
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: 'manual',
      cache: 'no-store',
      signal: request.signal,
    });
  } catch {
    return errorResponse(
      503,
      'service_unavailable',
      'Dashly is temporarily unreachable. Please try again in a moment.',
      requestId,
    );
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key) && key !== 'set-cookie') responseHeaders.set(key, value);
  });
  const setCookies = upstream.headers.getSetCookie();
  for (const cookie of setCookies) responseHeaders.append('set-cookie', cookie);

  if (path[0] === 'auth') {
    const hint = sessionHintFor(path.at(-1) ?? '', upstream.status, setCookies);
    if (hint) responseHeaders.append('set-cookie', hint);
  }
  if (!responseHeaders.has('x-request-id')) responseHeaders.set('x-request-id', requestId);
  // Uploaded photos never change (each upload gets a new name), so browsers may keep
  // them; everything else is personal or live and must not be cached.
  const isPhoto = path[0] === 'media' && upstream.ok;
  if (!isPhoto) responseHeaders.set('cache-control', 'no-store');

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;
export const HEAD = forward;
export const OPTIONS = forward;
