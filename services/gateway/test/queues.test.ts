import { describe, expect, it } from 'vitest';
import { queueKind, toQueueSummary, vhostOf } from '../src/admin/queues.js';

describe('queueKind', () => {
  it.each([
    [{ name: 'payment.events' }, 'main'],
    [{ name: 'payment.events.retry.1' }, 'retry'],
    [{ name: 'payment.events.retry.3' }, 'retry'],
    [{ name: 'payment.events.dlq' }, 'dlq'],
    [{ name: 'amq.gen-JzTY20BRgKO-HjmUJj0wLg', exclusive: true, auto_delete: true }, 'live'],
    [{ name: 'notification.live.abc', auto_delete: true }, 'live'],
    [{ name: 'notification.emails' }, 'main'],
  ] as const)('%o is %s', (queue, kind) => {
    expect(queueKind(queue)).toBe(kind);
  });
});

describe('toQueueSummary', () => {
  it('maps the management API fields and rounds rates', () => {
    expect(
      toQueueSummary({
        name: 'order.events',
        messages_ready: 4,
        messages_unacknowledged: 2,
        consumers: 1,
        message_stats: { publish_details: { rate: 1.23456 }, deliver_get_details: { rate: 0.5 } },
      }),
    ).toEqual({
      name: 'order.events',
      kind: 'main',
      messagesReady: 4,
      messagesUnacked: 2,
      consumers: 1,
      publishRate: 1.23,
      deliverRate: 0.5,
    });
  });

  it('defaults missing statistics to zero', () => {
    expect(toQueueSummary({ name: 'order.events.dlq' })).toMatchObject({
      kind: 'dlq',
      messagesReady: 0,
      messagesUnacked: 0,
      consumers: 0,
      publishRate: 0,
      deliverRate: 0,
    });
  });
});

describe('vhostOf', () => {
  it('reads the virtual host from an AMQP URL', () => {
    expect(vhostOf('amqp://u:p@rabbitmq:5672')).toBe('/');
    expect(vhostOf('amqp://u:p@rabbitmq:5672/')).toBe('/');
    expect(vhostOf('amqp://u:p@rabbitmq:5672/dashly')).toBe('dashly');
    expect(vhostOf('amqp://u:p@rabbitmq:5672/%2Fprod')).toBe('/prod');
  });
});
