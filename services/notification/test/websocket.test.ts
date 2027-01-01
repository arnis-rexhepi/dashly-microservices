import type { AuthUser } from '@dashly/node-kit';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { buildApp } from '../src/app.js';
import { LiveFanout } from '../src/live/fanout.js';
import { Hub } from '../src/live/hub.js';
import { KeyedThrottle } from '../src/live/throttle.js';
import { example, FakeDirectory, IDS, silentLogger, users } from './helpers.js';

/**
 * Accepts `token-<name>` for each test user and rejects anything else.
 * `short-lived` is the customer with a token that runs out a moment after connecting.
 */
const verifier = {
  verify(token: string): Promise<AuthUser> {
    if (token === 'short-lived') {
      return Promise.resolve({ ...users.customer, expiresAt: new Date(Date.now() + 150) });
    }
    const user = Object.values(users).find((u) => `token-${u.name}` === token);
    return user ? Promise.resolve(user) : Promise.reject(new Error('bad token'));
  },
};

type Message = Record<string, unknown>;

/** A test client that keeps every message and can wait for the next matching one. */
class Client {
  readonly messages: Message[] = [];
  closed: { code: number; reason: string } | null = null;
  private waiters: (() => void)[] = [];

  constructor(readonly socket: WebSocket) {
    socket.on('message', (data: Buffer) => {
      this.messages.push(JSON.parse(data.toString()) as Message);
      this.notify();
    });
    socket.on('close', (code: number, reason: Buffer) => {
      this.closed = { code, reason: reason.toString() };
      this.notify();
    });
  }

  send(message: unknown): void {
    this.socket.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  /** Resolves with the first message (old or new) that matches. */
  async next(match: Partial<Message>, timeoutMs = 2_000): Promise<Message> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.messages.find((m) => Object.entries(match).every(([k, v]) => m[k] === v));
      if (found) return found;
      if (Date.now() > deadline)
        throw new Error(
          `no message like ${JSON.stringify(match)} in ${JSON.stringify(this.messages)}`,
        );
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }

  async waitForClose(timeoutMs = 2_000): Promise<{ code: number; reason: string }> {
    const deadline = Date.now() + timeoutMs;
    while (!this.closed) {
      if (Date.now() > deadline) throw new Error('socket did not close');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return this.closed;
  }

  private notify(): void {
    const waiting = this.waiters;
    this.waiters = [];
    for (const resolve of waiting) resolve();
  }
}

describe('GET /ws', () => {
  let app: FastifyInstance;
  let hub: Hub;
  let directory: FakeDirectory;
  const clients: Client[] = [];

  beforeEach(async () => {
    hub = new Hub();
    directory = FakeDirectory.withExampleOrder();
    app = await buildApp({
      version: 'test',
      logger: silentLogger,
      hub,
      verifier,
      directory,
      sessionLimits: { notFoundRetryDelaysMs: [], burst: 10, perSecond: 1 },
    });
    await app.ready();
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) client.socket.terminate();
    await app.close();
  });

  async function connect(token?: string): Promise<Client> {
    let client: Client | undefined;
    const path = token ? `/ws?token=${encodeURIComponent(token)}` : '/ws';
    // Listen from the very first frame so the auto-subscribe answers are not missed.
    await app.injectWS(path, {}, { onInit: (socket) => (client = new Client(socket)) });
    clients.push(client!);
    return client!;
  }

  it('closes with 4401 when the token is missing or invalid', async () => {
    expect(await (await connect()).waitForClose()).toEqual({ code: 4401, reason: 'unauthorized' });
    expect(await (await connect('forged')).waitForClose()).toMatchObject({ code: 4401 });
    expect(hub.size).toBe(0);
  });

  it('closes with 4401 once the token runs out', async () => {
    const client = await connect('short-lived');
    await client.next({ type: 'subscribed', topic: `user:${IDS.customer}` });
    expect(await client.waitForClose()).toEqual({ code: 4401, reason: 'token expired' });
    // No more events go to a socket whose token ran out.
    expect(hub.size).toBe(0);
  });

  it('subscribes each user to their own feeds on connect', async () => {
    const customer = await connect(`token-${users.customer.name}`);
    await customer.next({ type: 'subscribed', topic: `user:${IDS.customer}` });

    const owner = await connect(`token-${users.owner.name}`);
    await owner.next({ type: 'subscribed', topic: `restaurant:${IDS.restaurant}` });

    const courier = await connect(`token-${users.courier.name}`);
    await courier.next({ type: 'subscribed', topic: `courier:${IDS.courier}` });

    const admin = await connect(`token-${users.admin.name}`);
    await admin.next({ type: 'subscribed', topic: 'admin' });

    expect(hub.size).toBe(4);
    expect(directory.remembered.map((u) => u.id)).toContain(IDS.customer);
  });

  it('lets the customer watch their order and pushes its events', async () => {
    const customer = await connect(`token-${users.customer.name}`);
    customer.send({ type: 'subscribe', topic: `order:${IDS.order}` });
    await customer.next({ type: 'subscribed', topic: `order:${IDS.order}` });

    const fanout = new LiveFanout({
      hub,
      directory,
      adminLocationThrottle: new KeyedThrottle(2_000),
    });
    const accepted = example('restaurant.order_accepted');
    await fanout.handle(accepted);

    const pushed = await customer.next({ type: 'event', topic: `order:${IDS.order}` });
    expect(pushed.event).toEqual({
      id: accepted.id,
      type: 'restaurant.order_accepted',
      occurredAt: accepted.occurredAt,
      data: accepted.data,
    });
  });

  it("refuses someone else's order and unknown topics", async () => {
    const stranger = await connect(`token-${users.stranger.name}`);
    stranger.send({ type: 'subscribe', topic: `order:${IDS.order}` });
    expect(await stranger.next({ type: 'error', topic: `order:${IDS.order}` })).toMatchObject({
      code: 'forbidden',
    });

    stranger.send({ type: 'subscribe', topic: 'admin' });
    expect(await stranger.next({ type: 'error', topic: 'admin' })).toMatchObject({
      code: 'forbidden',
    });

    stranger.send({ type: 'subscribe', topic: 'everything' });
    expect(await stranger.next({ type: 'error', topic: 'everything' })).toMatchObject({
      code: 'invalid_topic',
    });

    // Nothing for the order reaches them.
    const fanout = new LiveFanout({
      hub,
      directory,
      adminLocationThrottle: new KeyedThrottle(2_000),
    });
    await fanout.handle(example('restaurant.order_ready'));
    expect(stranger.messages.filter((m) => m.type === 'event')).toEqual([]);
  });

  it('answers pings and rejects malformed messages', async () => {
    const customer = await connect(`token-${users.customer.name}`);
    customer.send({ type: 'ping' });
    await customer.next({ type: 'pong' });
    customer.send('not json');
    expect(await customer.next({ type: 'error' })).toMatchObject({ code: 'invalid_message' });
  });

  it('stops listening after unsubscribe', async () => {
    const admin = await connect(`token-${users.admin.name}`);
    admin.send({ type: 'subscribe', topic: `order:${IDS.order}` });
    await admin.next({ type: 'subscribed', topic: `order:${IDS.order}` });
    admin.send({ type: 'unsubscribe', topic: `order:${IDS.order}` });
    admin.send({ type: 'ping' });
    await admin.next({ type: 'pong' });
    expect(hub.hasSubscribers(`order:${IDS.order}`)).toBe(false);
  });

  it('rate-limits a client that floods the socket', async () => {
    const customer = await connect(`token-${users.customer.name}`);
    for (let i = 0; i < 15; i += 1) customer.send({ type: 'ping' });
    expect(await customer.next({ type: 'error' })).toMatchObject({ code: 'rate_limited' });
  });

  it('tells a plain HTTP request to upgrade', async () => {
    const response = await app.inject({ method: 'GET', url: '/ws' });
    expect(response.statusCode).toBe(426);
    expect(response.json()).toMatchObject({ error: { code: 'upgrade_required' } });
  });

  it('describes the socket protocol in the OpenAPI document', async () => {
    const response = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(response.statusCode).toBe(200);
    const doc = response.json<{ paths: Record<string, { get?: { description?: string } }> }>();
    expect(doc.paths['/ws']?.get?.description).toContain('4401');
    expect(doc.paths['/health/ready']).toBeUndefined();
  });
});
