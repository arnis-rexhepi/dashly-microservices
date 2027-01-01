import { ApiError, networkError, parseApiError } from './errors';

type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Sent as JSON, except a Blob (such as an image), which is sent as is with its own type. */
  body?: unknown;
  query?: Record<string, QueryValue>;
  headers?: Record<string, string>;
  /** Send the access token. Public endpoints such as sign-in set this to false. */
  auth?: boolean;
  signal?: AbortSignal;
}

export interface ApiClientOptions {
  /** Prefix for every path, "/api" in the browser. */
  baseUrl: string;
  fetch?: typeof fetch;
  /** The current access token, or null when signed out. */
  getAccessToken: () => string | null;
  /**
   * Gets a fresh access token with the refresh cookie. Resolves to null when the
   * session cannot be restored, which means the person has to sign in again.
   */
  refreshAccessToken: () => Promise<string | null>;
}

export type ApiRequest = <T>(path: string, options?: RequestOptions) => Promise<T>;

/** Adds query parameters to a path, skipping empty values. */
export function withQuery(path: string, query?: Record<string, QueryValue>): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    params.set(key, String(value));
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined;
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Creates the typed fetch function every screen uses. It sends the access token,
 * turns error bodies into ApiError, and on a 401 refreshes the session once and
 * retries, so an expired token never shows up as an error to the person.
 */
export function createApiClient(options: ApiClientOptions): ApiRequest {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));

  async function send(path: string, init: RequestOptions, token: string | null) {
    const headers: Record<string, string> = { Accept: 'application/json', ...init.headers };
    const isBlob = typeof Blob !== 'undefined' && init.body instanceof Blob;
    if (init.body !== undefined) {
      headers['Content-Type'] = isBlob ? (init.body as Blob).type : 'application/json';
    }
    if (token) headers.Authorization = `Bearer ${token}`;

    try {
      return await doFetch(`${options.baseUrl}${withQuery(path, init.query)}`, {
        method: init.method ?? 'GET',
        headers,
        body:
          init.body === undefined
            ? undefined
            : isBlob
              ? (init.body as Blob)
              : JSON.stringify(init.body),
        credentials: 'same-origin',
        cache: 'no-store',
        signal: init.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw networkError();
    }
  }

  return async function request<T>(path: string, init: RequestOptions = {}): Promise<T> {
    const useAuth = init.auth ?? true;
    const sentToken = useAuth ? options.getAccessToken() : null;
    let response = await send(path, init, sentToken);

    if (response.status === 401 && useAuth) {
      // If another request already got a new token while this one was in flight,
      // use it instead of refreshing again.
      const current = options.getAccessToken();
      const freshToken =
        current && current !== sentToken ? current : await options.refreshAccessToken();
      if (freshToken) response = await send(path, init, freshToken);
    }

    const body = await readBody(response);
    if (!response.ok) {
      throw parseApiError(response.status, body, response.headers);
    }
    return body as T;
  };
}

/** Normalises list endpoints that answer either `T[]` or `{ items: T[] }`. */
export function toList<T>(value: T[] | { items: T[] } | null | undefined): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : value.items;
}

export { ApiError };
