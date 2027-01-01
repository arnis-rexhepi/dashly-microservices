import { describe, expect, it } from 'vitest';
import {
  deadLetterQueue,
  isDeadLetterQueue,
  isRetryQueue,
  retryQueue,
  stripDeathHeaders,
  workQueueOf,
} from '../src/index.js';

describe('queue names', () => {
  it('recognises dead-letter and retry queues by their names', () => {
    expect(isDeadLetterQueue(deadLetterQueue('payment.events'))).toBe(true);
    expect(isDeadLetterQueue('payment.events')).toBe(false);
    expect(isDeadLetterQueue('.dlq')).toBe(false);
    expect(isDeadLetterQueue('bad name.dlq')).toBe(false);
    expect(isRetryQueue(retryQueue('payment.events', 2))).toBe(true);
    expect(isRetryQueue('payment.events.dlq')).toBe(false);
  });

  it('finds the work queue behind a dead-letter or retry queue', () => {
    expect(workQueueOf('payment.events.dlq')).toBe('payment.events');
    expect(workQueueOf('payment.events.retry.3')).toBe('payment.events');
    expect(workQueueOf('payment.events')).toBeNull();
  });
});

describe('stripDeathHeaders', () => {
  it("drops RabbitMQ's dead-lettering headers and keeps everything else", () => {
    expect(
      stripDeathHeaders({
        'x-death': [{ count: 1 }],
        'x-first-death-reason': 'rejected',
        'x-last-death-queue': 'payment.events',
        'x-retry-count': 2,
        traceparent: '00-abc-def-01',
      }),
    ).toEqual({ 'x-retry-count': 2, traceparent: '00-abc-def-01' });
  });
});
