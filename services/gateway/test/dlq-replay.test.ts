import { describe, expect, it } from 'vitest';
import { createLogger } from '@dashly/node-kit';
import { replayDeadLetters, replayHeaders } from '../src/admin/dlq-replay.js';

describe('replayDeadLetters', () => {
  it('refuses anything that is not a dead-letter queue before connecting', async () => {
    for (const dlq of ['payment.events', 'payment.events.retry.1', '.dlq', 'bad name.dlq']) {
      await expect(
        replayDeadLetters({
          // Nothing listens here; the name check must fail first.
          url: 'amqp://guest:guest@127.0.0.1:1',
          dlq,
          limit: 1,
          logger: createLogger('gateway-test', 'silent'),
        }),
      ).rejects.toMatchObject({ statusCode: 400, code: 'not_a_dead_letter_queue' });
    }
  });
});

describe('replayHeaders', () => {
  const body = Buffer.from(JSON.stringify({ type: 'order.created', version: 1 }));

  it('resets the retry count and keeps the last error as the previous one', () => {
    const headers = replayHeaders(
      {
        'x-retry-count': 3,
        'x-last-error': 'payment provider timed out',
        'x-failed-at': '2026-12-21T10:00:00.000Z',
        'x-original-routing-key': 'order.created.v1',
        'x-death': [{ count: 1 }],
        'x-first-death-reason': 'rejected',
        'x-delivery-count': 2,
        traceparent: '00-abc-def-01',
      },
      body,
    );
    expect(headers).toEqual({
      'x-retry-count': 0,
      'x-previous-error': 'payment provider timed out',
      'x-original-routing-key': 'order.created.v1',
      traceparent: '00-abc-def-01',
    });
  });

  it('rebuilds a missing routing key from the envelope', () => {
    expect(replayHeaders({}, body)).toEqual({
      'x-retry-count': 0,
      'x-original-routing-key': 'order.created.v1',
    });
    expect(replayHeaders({}, Buffer.from('not json'))).toEqual({ 'x-retry-count': 0 });
  });
});
