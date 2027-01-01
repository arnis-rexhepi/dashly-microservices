import type { FastifyInstance } from 'fastify';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testApp } from './helpers/app.js';
import { startTokenFactory, type TokenFactory } from './helpers/tokens.js';
import { startWsServer, type FakeWsServer } from './helpers/ws-server.js';

let tokens: TokenFactory;
let upstream: FakeWsServer;
let app: FastifyInstance;
let base: string;

beforeAll(async () => {
  tokens = await startTokenFactory();
  upstream = await startWsServer();
  app = await testApp({ env: { AUTH_JWKS_URL: tokens.jwksUrl, NOTIFICATION_URL: upstream.url } });
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app.close();
  await Promise.all([upstream.close(), tokens.close()]);
});

/** Opens a socket and resolves with the first message, or rejects when the connection is refused. */
function firstMessage(url: string, send: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.addEventListener('open', () => socket.send(send));
    socket.addEventListener('message', (event) => {
      resolve(String(event.data));
      socket.close();
    });
    socket.addEventListener('error', () => reject(new Error('connection refused')));
  });
}

describe('WebSocket proxy', () => {
  it('forwards a socket with a valid token to the notification service', async () => {
    const token = tokens.token({ sub: 'customer-7' });
    await expect(firstMessage(`${base}/api/ws?token=${token}`, 'ping')).resolves.toBe('echo:ping');

    const [upgrade] = upstream.upgrades;
    expect(upgrade?.url).toBe(`/ws?token=${token}`);
    expect(upgrade?.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(upgrade?.headers.cookie).toBeUndefined();
  });

  it('refuses the upgrade without a valid token', async () => {
    const before = upstream.upgrades.length;
    await expect(firstMessage(`${base}/api/ws`, 'ping')).rejects.toThrow('connection refused');
    await expect(firstMessage(`${base}/api/ws?token=forged`, 'ping')).rejects.toThrow(
      'connection refused',
    );
    expect(upstream.upgrades).toHaveLength(before);
  });

  it('answers 401 in the shared shape to a plain HTTP request without a token', async () => {
    const res = await fetch(`${base.replace('ws:', 'http:')}/api/ws`);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: 'unauthorized' } });
  });
});
