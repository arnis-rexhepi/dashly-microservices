import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveSocket, type SocketLike } from './live-socket';

/** A fake WebSocket that records what the client sends and lets the test drive it. */
class FakeSocket implements SocketLike {
  readyState = 0;
  sent: unknown[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(readonly url: string) {}

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  drop() {
    this.readyState = 3;
    this.onclose?.(new CloseEvent('close'));
  }
  receive(message: unknown) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(message) }));
  }
}

function setup() {
  const sockets: FakeSocket[] = [];
  const getToken = vi.fn(async (forceRefresh: boolean) => (forceRefresh ? 'refreshed' : 'token'));
  const live = new LiveSocket({
    url: 'ws://gateway/api/ws',
    getToken,
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    backoff: () => 1_000,
    pingIntervalMs: 25_000,
  });
  return { live, sockets, getToken };
}

describe('LiveSocket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('connects with the token and subscribes to topics added before it opened', async () => {
    const { live, sockets } = setup();
    live.subscribe('order:1', () => {});
    live.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(sockets[0]?.url).toBe('ws://gateway/api/ws?token=token');
    sockets[0]!.open();
    expect(sockets[0]!.sent).toEqual([{ type: 'subscribe', topic: 'order:1' }]);
    expect(live.getStatus()).toBe('open');
  });

  it('resubscribes every topic after a reconnect', async () => {
    const { live, sockets } = setup();
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.open();
    live.subscribe('order:1', () => {});
    live.subscribe('restaurant:9', () => {});

    sockets[0]!.drop();
    expect(live.getStatus()).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1_000);
    sockets[1]!.open();

    expect(sockets[1]!.sent).toEqual([
      { type: 'subscribe', topic: 'order:1' },
      { type: 'subscribe', topic: 'restaurant:9' },
    ]);
  });

  it('asks for a refreshed token when the last attempt never opened', async () => {
    const { live, sockets, getToken } = setup();
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    // The server refused the connection before it opened (for example an expired token).
    sockets[0]!.drop();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(getToken).toHaveBeenLastCalledWith(true);
    expect(sockets[1]?.url).toContain('token=refreshed');
  });

  it('subscribes once per topic and unsubscribes after the last listener leaves', async () => {
    const { live, sockets } = setup();
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.open();

    const stopA = live.subscribe('order:1', () => {});
    const stopB = live.subscribe('order:1', () => {});
    stopA();
    expect(sockets[0]!.sent).toEqual([{ type: 'subscribe', topic: 'order:1' }]);
    stopB();
    expect(sockets[0]!.sent).toEqual([
      { type: 'subscribe', topic: 'order:1' },
      { type: 'unsubscribe', topic: 'order:1' },
    ]);
  });

  it('delivers events only to listeners of their topic', async () => {
    const { live, sockets } = setup();
    const onOrder = vi.fn();
    const onOther = vi.fn();
    live.subscribe('order:1', onOrder);
    live.subscribe('order:2', onOther);
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.open();

    const event = { id: 'e1', type: 'order.paid', occurredAt: '2026-12-21T12:00:00Z', data: {} };
    sockets[0]!.receive({ type: 'event', topic: 'order:1', event });
    sockets[0]!.receive({ type: 'pong' });

    expect(onOrder).toHaveBeenCalledWith(event, 'order:1');
    expect(onOther).not.toHaveBeenCalled();
  });

  it('pings every 25 seconds while open and stops for good on stop()', async () => {
    const { live, sockets } = setup();
    live.start();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.open();
    await vi.advanceTimersByTimeAsync(50_000);
    expect(
      sockets[0]!.sent.filter((message) => (message as { type: string }).type === 'ping'),
    ).toHaveLength(2);

    live.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(1);
    expect(live.getStatus()).toBe('idle');
  });
});
