import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '@/lib/api/client';
import type { Session } from '@/lib/api/types';
import { SessionStore, type ChannelLike, type LocksLike } from './session-store';

const user = {
  id: 'u1',
  email: 'ana@dashly.test',
  name: 'Arta Krasniqi',
  role: 'customer' as const,
  createdAt: '2026-12-01T10:00:00.000Z',
};

function session(token: string): Session {
  return { user, accessToken: token, expiresIn: 900 };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** A Web Locks stand-in that runs callbacks one after another, like the browser does. */
function serialLocks(): LocksLike {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    request<T>(_name: string, callback: () => Promise<T>) {
      const run = tail.then(callback, callback);
      tail = run.catch(() => undefined);
      return run;
    },
  };
}

/** Two BroadcastChannel stand-ins wired to each other. */
function channelPair(): [ChannelLike, ChannelLike] {
  const a: ChannelLike = {
    onmessage: null,
    postMessage: (m) => b.onmessage?.({ data: m } as MessageEvent),
  };
  const b: ChannelLike = {
    onmessage: null,
    postMessage: (m) => a.onmessage?.({ data: m } as MessageEvent),
  };
  return [a, b];
}

describe('SessionStore refresh', () => {
  it('sends exactly one refresh when several requests get a 401 at once', async () => {
    let refreshCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/refresh') {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return json(session('fresh-token'));
      }
      const auth = new Headers(init?.headers).get('Authorization');
      return auth === 'Bearer fresh-token'
        ? json({ ok: true })
        : json({ error: { code: 'unauthorized', message: 'Expired' } }, 401);
    });

    const store = new SessionStore({ fetch: fetchMock, channel: null, locks: serialLocks() });
    store.setSession(session('stale-token'));
    const request = createApiClient({
      baseUrl: '/api',
      fetch: fetchMock,
      getAccessToken: () => store.getAccessToken(),
      refreshAccessToken: () => store.refresh(),
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) => request<{ ok: boolean }>(`/orders/${index}`)),
    );

    expect(results.every((result) => result.ok)).toBe(true);
    expect(refreshCalls).toBe(1);
  });

  it('uses the token another tab just refreshed instead of refreshing again', async () => {
    const [channelA, channelB] = channelPair();
    const locks = serialLocks();
    let refreshCalls = 0;
    const fetchMock = vi.fn(async () => {
      refreshCalls += 1;
      return json(session(`token-${refreshCalls}`));
    });

    const tabA = new SessionStore({ fetch: fetchMock, channel: channelA, locks });
    const tabB = new SessionStore({ fetch: fetchMock, channel: channelB, locks });

    const [tokenA, tokenB] = await Promise.all([tabA.refresh(), tabB.refresh()]);

    expect(refreshCalls).toBe(1);
    expect(tokenA).toBe('token-1');
    expect(tokenB).toBe('token-1');
    expect(tabB.getState().status).toBe('authenticated');
  });

  it('signs out when the refresh token was rejected', async () => {
    const fetchMock = vi.fn(async () =>
      json({ error: { code: 'invalid_refresh_token', message: 'Session ended' } }, 401),
    );
    const store = new SessionStore({ fetch: fetchMock, channel: null, locks: null });
    store.setSession(session('old'));

    await expect(store.refresh()).resolves.toBeNull();
    expect(store.getState().status).toBe('anonymous');
    expect(store.getAccessToken()).toBeNull();
  });

  it('skips the refresh call on load when there is no session hint cookie', async () => {
    const fetchMock = vi.fn();
    const store = new SessionStore({
      fetch: fetchMock,
      channel: null,
      locks: null,
      hasSessionHint: () => false,
    });
    await store.restore();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.getState().status).toBe('anonymous');
  });

  it('signing out in one tab signs out the others', async () => {
    const [channelA, channelB] = channelPair();
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const tabA = new SessionStore({ fetch: fetchMock, channel: channelA, locks: null });
    const tabB = new SessionStore({ fetch: fetchMock, channel: channelB, locks: null });
    tabA.setSession(session('t'));
    expect(tabB.getState().status).toBe('authenticated');

    await tabA.signOut();
    expect(tabB.getState().status).toBe('anonymous');
  });
});
