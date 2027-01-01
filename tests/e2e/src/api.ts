import { randomUUID } from 'node:crypto';

export const GATEWAY_URL = process.env.E2E_GATEWAY_URL ?? 'http://localhost:8080';
export const WS_URL = process.env.E2E_WS_URL ?? GATEWAY_URL.replace(/^http/, 'ws') + '/api/ws';
export const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD ?? 'dashly-demo-2026';

/** Error thrown for any non-2xx answer, carrying the shared error body. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly requestId: string | undefined,
    message: string,
  ) {
    super(`${status} ${code}: ${message}${requestId ? ` (request ${requestId})` : ''}`);
  }
}

interface ErrorBody {
  error?: { code?: string; message?: string; requestId?: string };
}

/** A signed-in user talking to the gateway like the web app does. */
export class Client {
  constructor(
    readonly token: string,
    readonly user: { id: string; email: string; name: string; role: string },
  ) {}

  get<T>(path: string): Promise<T> {
    return request<T>('GET', path, { token: this.token });
  }

  post<T>(path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
    return request<T>('POST', path, { token: this.token, body, headers });
  }
}

interface Session {
  accessToken: string;
  user: { id: string; email: string; name: string; role: string };
}

/** Calls the gateway and returns the parsed JSON, or throws ApiError. */
export async function request<T>(
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<T> {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';

  const res = await fetch(GATEWAY_URL + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = (data as ErrorBody | undefined)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? 'unknown',
      err?.requestId ?? res.headers.get('x-request-id') ?? undefined,
      err?.message ?? text,
    );
  }
  return data as T;
}

/** Signs in an existing account. */
export async function login(email: string, password = DEMO_PASSWORD): Promise<Client> {
  const s = await request<Session>('POST', '/api/auth/login', { body: { email, password } });
  return new Client(s.accessToken, s.user);
}

/** Creates a fresh account so every run starts from a clean history. */
export async function register(role: 'customer' | 'courier' | 'restaurant'): Promise<Client> {
  const id = randomUUID().slice(0, 8);
  const s = await request<Session>('POST', '/api/auth/register', {
    body: {
      email: `e2e-${role}-${id}@dashly.test`,
      password: `e2e-password-${id}`,
      name: `E2E ${role} ${id}`,
      role,
    },
  });
  return new Client(s.accessToken, s.user);
}

/**
 * Calls `check` until it returns a value (not undefined) or the time runs out.
 * Errors from `check` count as "not yet", so 404s while an event is in flight are fine.
 */
export async function eventually<T>(
  what: string,
  check: () => Promise<T | undefined>,
  timeoutMs = 30_000,
  intervalMs = 500,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value !== undefined) return value;
    } catch (err) {
      last = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  const reason = last instanceof Error ? ` Last error: ${last.message}` : '';
  throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}.${reason}`);
}
