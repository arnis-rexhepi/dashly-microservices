import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import {
  AppError,
  createServer,
  errorCodeForStatus,
  errorResponseJsonSchema,
  errorResponseSchema,
} from '../src/index.js';

const logger = pino({ level: 'silent' });

describe('createServer', () => {
  it('returns AppErrors in the shared error shape and echoes the request id', async () => {
    const app = createServer({ service: 'test', version: '1', logger });
    app.get('/boom', () => {
      throw AppError.conflict('already_paid', 'This order is already paid.');
    });
    const res = await app.inject({ url: '/boom', headers: { 'x-request-id': 'req-abcdef12' } });
    expect(res.statusCode).toBe(409);
    expect(res.headers['x-request-id']).toBe('req-abcdef12');
    expect(res.json()).toEqual({
      error: {
        code: 'already_paid',
        message: 'This order is already paid.',
        requestId: 'req-abcdef12',
      },
    });
  });

  it('hides internal errors behind a generic 500', async () => {
    const app = createServer({ service: 'test', version: '1', logger });
    app.get('/crash', () => {
      throw new Error('database password is wrong');
    });
    const res = await app.inject({ url: '/crash' });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('password');
  });

  it('reports readiness from its checks', async () => {
    const app = createServer({
      service: 'test',
      version: '1',
      logger,
      checks: { db: async () => {}, broker: () => Promise.reject(new Error('down')) },
    });
    const res = await app.inject({ url: '/health/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: 'down',
      checks: { db: { status: 'up' }, broker: { status: 'down' } },
    });
  });

  it('answers unknown routes with a JSON 404', async () => {
    const app = createServer({ service: 'test', version: '1', logger });
    const res = await app.inject({ url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'not_found' } });
  });

  it('answers input errors with 422 validation_failed and one message per field', async () => {
    const app = createServer({ service: 'test', version: '1', logger });
    app.get('/check', () => {
      throw AppError.validation({ outcome: 'is required' });
    });
    const res = await app.inject({ url: '/check' });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      error: {
        code: 'validation_failed',
        message: 'Some fields are invalid.',
        fields: { outcome: 'is required' },
      },
    });
  });

  it('gives client errors from Fastify the code of their status', async () => {
    const app = createServer({ service: 'test', version: '1', logger });
    app.post('/json', () => ({ ok: true }));
    const res = await app.inject({
      method: 'POST',
      url: '/json',
      headers: { 'content-type': 'text/csv' },
      payload: 'a,b',
    });
    expect(res.statusCode).toBe(415);
    expect(res.json()).toMatchObject({ error: { code: 'unsupported_media_type' } });
  });
});

describe('error helpers', () => {
  it('names a 503 service_unavailable', () => {
    expect(AppError.unavailable('Try again soon.')).toMatchObject({
      statusCode: 503,
      code: 'service_unavailable',
    });
    expect(errorCodeForStatus(503)).toBe('service_unavailable');
    expect(errorCodeForStatus(418)).toBe('bad_request');
  });

  it('describes the error shape as Zod and as plain JSON Schema', () => {
    const body = { error: { code: 'not_found', message: 'Nope.', fields: { id: 'unknown' } } };
    expect(errorResponseSchema.parse(body)).toEqual(body);
    expect(errorResponseJsonSchema).toMatchObject({
      type: 'object',
      required: ['error'],
      properties: { error: { required: ['code', 'message'] } },
    });
    expect(errorResponseJsonSchema).not.toHaveProperty('$schema');
  });
});
