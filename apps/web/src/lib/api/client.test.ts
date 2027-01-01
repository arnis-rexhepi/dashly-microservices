import { describe, expect, it, vi } from 'vitest';
import { createApiClient, toList, withQuery } from './client';
import { ApiError, parseApiError } from './errors';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('parseApiError', () => {
  it('reads the shared error shape', () => {
    const error = parseApiError(422, {
      error: {
        code: 'validation_failed',
        message: 'Some fields are invalid.',
        fields: { 'items.0.quantity': 'must be at least 1' },
        requestId: 'req-123',
      },
    });
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('validation_failed');
    expect(error.status).toBe(422);
    expect(error.fields).toEqual({ 'items.0.quantity': 'must be at least 1' });
    expect(error.requestId).toBe('req-123');
  });

  it('falls back to sensible values for bodies in another shape', () => {
    const error = parseApiError(
      503,
      '<html>Bad gateway</html>',
      new Headers({ 'x-request-id': 'hdr-1' }),
    );
    expect(error.code).toBe('service_unavailable');
    expect(error.message).toMatch(/temporarily unavailable/);
    expect(error.requestId).toBe('hdr-1');
  });

  it('keeps Retry-After from rate-limit answers', () => {
    const error = parseApiError(
      429,
      { error: { code: 'too_many_attempts', message: 'Slow down' } },
      new Headers({ 'retry-after': '42' }),
    );
    expect(error.retryAfterSeconds).toBe(42);
  });
});

describe('createApiClient', () => {
  it('sends the access token and parses JSON', async () => {
    const fetchMock = vi.fn(async () => json({ id: 'o1' }));
    const request = createApiClient({
      baseUrl: '/api',
      fetch: fetchMock,
      getAccessToken: () => 'token-1',
      refreshAccessToken: async () => null,
    });

    await expect(request('/orders/o1')).resolves.toEqual({ id: 'o1' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/orders/o1');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer token-1');
  });

  it('refreshes once on a 401 and retries with the new token', async () => {
    let token = 'expired';
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
      new Headers(init?.headers).get('Authorization') === 'Bearer fresh'
        ? json({ ok: true })
        : json({ error: { code: 'unauthorized', message: 'Expired' } }, 401),
    );
    const refresh = vi.fn(async () => {
      token = 'fresh';
      return token;
    });
    const request = createApiClient({
      baseUrl: '/api',
      fetch: fetchMock,
      getAccessToken: () => token,
      refreshAccessToken: refresh,
    });

    await expect(request('/orders')).resolves.toEqual({ ok: true });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives up with the 401 when the session cannot be refreshed', async () => {
    const fetchMock = vi.fn(async () =>
      json({ error: { code: 'unauthorized', message: 'Please sign in', requestId: 'r-9' } }, 401),
    );
    const request = createApiClient({
      baseUrl: '/api',
      fetch: fetchMock,
      getAccessToken: () => 'expired',
      refreshAccessToken: async () => null,
    });

    await expect(request('/orders')).rejects.toMatchObject({ status: 401, requestId: 'r-9' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not refresh for public calls', async () => {
    const refresh = vi.fn(async () => 'x');
    const request = createApiClient({
      baseUrl: '/api',
      fetch: async () => json({ error: { code: 'invalid_credentials', message: 'Nope' } }, 401),
      getAccessToken: () => null,
      refreshAccessToken: refresh,
    });
    await expect(
      request('/auth/login', { method: 'POST', body: {}, auth: false }),
    ).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('turns a network failure into a network_error', async () => {
    const request = createApiClient({
      baseUrl: '/api',
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
      getAccessToken: () => null,
      refreshAccessToken: async () => null,
    });
    await expect(request('/restaurants')).rejects.toMatchObject({
      code: 'network_error',
      status: 0,
    });
  });

  it('treats 204 as an empty success', async () => {
    const request = createApiClient({
      baseUrl: '/api',
      fetch: async () => new Response(null, { status: 204 }),
      getAccessToken: () => 't',
      refreshAccessToken: async () => null,
    });
    await expect(request('/partner/menu/items/1', { method: 'DELETE' })).resolves.toBeUndefined();
  });
});

describe('helpers', () => {
  it('builds query strings without empty values', () => {
    expect(withQuery('/restaurants', { q: 'byrek', cuisine: '', openNow: false, page: 2 })).toBe(
      '/restaurants?q=byrek&page=2',
    );
    expect(withQuery('/restaurants', {})).toBe('/restaurants');
  });

  it('accepts both list shapes', () => {
    expect(toList([1, 2])).toEqual([1, 2]);
    expect(toList({ items: [3] })).toEqual([3]);
    expect(toList(undefined)).toEqual([]);
  });
});
