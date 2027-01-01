/**
 * Every service answers errors with the same body:
 * `{ "error": { "code", "message", "fields"?, "requestId" } }`.
 * ApiError carries those fields so screens can switch on `code` and show the
 * `requestId` that support needs to find the request in the logs.
 */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fields: Record<string, string>;
  readonly requestId: string | null;
  /** Seconds to wait before trying again, from a 429's Retry-After header. */
  readonly retryAfterSeconds: number | null;

  constructor(init: {
    code: string;
    message: string;
    status: number;
    fields?: Record<string, string>;
    requestId?: string | null;
    retryAfterSeconds?: number | null;
  }) {
    super(init.message);
    this.name = 'ApiError';
    this.code = init.code;
    this.status = init.status;
    this.fields = init.fields ?? {};
    this.requestId = init.requestId ?? null;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
  }
}

/** True for errors that come from the API in the shared error shape. */
export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** A short, human message for any error a request can throw, for alerts and toasts. */
export function errorMessage(error: unknown): string {
  if (!isApiError(error)) return 'Something went wrong on our side. Please try again.';
  if (
    (error.code === 'rate_limited' || error.code === 'too_many_attempts') &&
    error.retryAfterSeconds
  ) {
    return `Too many tries. Please wait ${error.retryAfterSeconds} seconds.`;
  }
  return error.message;
}

const FALLBACK_MESSAGES: Record<number, string> = {
  400: 'The request was not understood.',
  401: 'Please sign in to continue.',
  403: 'You do not have access to this.',
  404: 'We could not find that.',
  409: 'That is no longer possible.',
  422: 'Some fields are invalid.',
  429: 'Too many requests. Please wait a moment and try again.',
  503: 'This part of Dashly is temporarily unavailable.',
};

const FALLBACK_CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  422: 'validation_failed',
  429: 'rate_limited',
  503: 'service_unavailable',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toFieldMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const fields: Record<string, string> = {};
  for (const [key, message] of Object.entries(value)) {
    if (typeof message === 'string') fields[key] = message;
    else if (Array.isArray(message) && typeof message[0] === 'string') fields[key] = message[0];
  }
  return fields;
}

/**
 * Builds an ApiError from a failed response body. Bodies that do not follow the
 * shared shape (a proxy error page, an empty body) still give a sensible error.
 */
export function parseApiError(
  status: number,
  body: unknown,
  headers: Headers | null = null,
): ApiError {
  const error = isRecord(body) && isRecord(body.error) ? body.error : null;
  const code =
    typeof error?.code === 'string'
      ? error.code
      : (FALLBACK_CODES[status] ?? (status >= 500 ? 'server_error' : 'request_failed'));
  const message =
    typeof error?.message === 'string' && error.message.length > 0
      ? error.message
      : (FALLBACK_MESSAGES[status] ?? 'Something went wrong on our side. Please try again.');
  const requestId =
    typeof error?.requestId === 'string' ? error.requestId : (headers?.get('x-request-id') ?? null);
  const retryAfter = Number.parseInt(headers?.get('retry-after') ?? '', 10);

  return new ApiError({
    code,
    message,
    status,
    fields: toFieldMap(error?.fields),
    requestId,
    retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : null,
  });
}

/** The error used when the request never reached the server (offline, DNS, CORS). */
export function networkError(): ApiError {
  return new ApiError({
    code: 'network_error',
    message: 'We could not reach Dashly. Check your connection and try again.',
    status: 0,
  });
}
