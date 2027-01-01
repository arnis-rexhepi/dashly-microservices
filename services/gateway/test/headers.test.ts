import { describe, expect, it } from 'vitest';
import { clientResponseHeaders, upstreamRequestHeaders } from '../src/proxy/headers.js';

const ctx = {
  requestId: 'req-12345678',
  clientIp: '203.0.113.7',
  protocol: 'https',
  host: 'api.dashly.test',
};

describe('upstreamRequestHeaders', () => {
  const incoming = {
    authorization: 'Bearer abc',
    cookie: 'dashly_refresh=secret',
    connection: 'keep-alive, x-custom-hop',
    'keep-alive': 'timeout=5',
    'x-custom-hop': '1',
    upgrade: 'h2c',
    'x-forwarded-for': '6.6.6.6',
    'content-type': 'application/json',
  };

  it('keeps Authorization, sets the request id and drops hop-by-hop headers', () => {
    const headers = upstreamRequestHeaders(incoming, { ...ctx, service: 'order' });
    expect(headers).toMatchObject({
      authorization: 'Bearer abc',
      'content-type': 'application/json',
      'x-request-id': 'req-12345678',
      'x-forwarded-for': '203.0.113.7',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'api.dashly.test',
    });
    for (const name of ['connection', 'keep-alive', 'x-custom-hop', 'upgrade', 'cookie']) {
      expect(headers).not.toHaveProperty(name);
    }
  });

  it('forwards cookies only to the auth service', () => {
    expect(upstreamRequestHeaders(incoming, { ...ctx, service: 'auth' }).cookie).toBe(
      'dashly_refresh=secret',
    );
  });
});

describe('clientResponseHeaders', () => {
  const upstream = {
    'content-type': 'application/json',
    'set-cookie': ['dashly_refresh=new; HttpOnly'],
    server: 'uvicorn',
    'x-powered-by': 'Express',
    'transfer-encoding': 'chunked',
    'x-request-id': 'something-else',
  };

  it('drops banners and hop-by-hop headers and sets our request id', () => {
    const headers = clientResponseHeaders(upstream, {
      service: 'order',
      requestId: 'req-12345678',
    });
    expect(headers).toEqual({ 'content-type': 'application/json', 'x-request-id': 'req-12345678' });
  });

  it('lets only the auth service set cookies', () => {
    expect(
      clientResponseHeaders(upstream, { service: 'auth', requestId: 'r' })['set-cookie'],
    ).toEqual(['dashly_refresh=new; HttpOnly']);
  });
});
