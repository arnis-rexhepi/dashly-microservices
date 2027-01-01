import type { Channel } from 'amqplib';

/** Names shared by every service, whatever its language. */
export const EVENTS_EXCHANGE = 'dashly.events';
export const DEAD_LETTER_EXCHANGE = 'dashly.dlx';

export const HEADER_RETRY_COUNT = 'x-retry-count';
export const HEADER_LAST_ERROR = 'x-last-error';
export const HEADER_ORIGINAL_ROUTE = 'x-original-routing-key';
export const HEADER_FAILED_AT = 'x-failed-at';
export const HEADER_REQUEST_ID = 'x-request-id';

/** Waits before each new attempt. After the last one the message goes to the DLQ. */
export const RETRY_DELAYS_MS = [1_000, 5_000, 30_000] as const;

export const retryQueue = (queue: string, attempt: number) => `${queue}.retry.${attempt}`;
export const deadLetterQueue = (queue: string) => `${queue}.dlq`;

/** A dead-letter queue name, such as `payment.events.dlq`. */
export const DEAD_LETTER_QUEUE_NAME = /^[A-Za-z0-9._-]+\.dlq$/;
const RETRY_QUEUE_NAME = /^([A-Za-z0-9._-]+)\.retry\.\d+$/;

/** True for a dead-letter queue, such as `payment.events.dlq`. */
export function isDeadLetterQueue(name: string): boolean {
  return DEAD_LETTER_QUEUE_NAME.test(name);
}

/** True for a retry delay queue, such as `payment.events.retry.2`. */
export function isRetryQueue(name: string): boolean {
  return RETRY_QUEUE_NAME.test(name);
}

/**
 * The work queue a dead-letter or retry queue belongs to (`payment.events.dlq`
 * gives `payment.events`), or null for any other name.
 */
export function workQueueOf(name: string): string | null {
  if (isDeadLetterQueue(name)) return name.slice(0, -'.dlq'.length);
  return RETRY_QUEUE_NAME.exec(name)?.[1] ?? null;
}

/**
 * Drops RabbitMQ's own dead-lettering bookkeeping (`x-death` and friends). Those
 * headers grow with every hop, and they would confuse the broker when a message
 * is published again.
 */
export function stripDeathHeaders(headers: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([key]) =>
        key !== 'x-death' && !key.startsWith('x-first-death') && !key.startsWith('x-last-death'),
    ),
  );
}

/** Creates the shared exchanges. Declaring is idempotent. */
export async function declareExchanges(ch: Channel): Promise<void> {
  await ch.assertExchange(EVENTS_EXCHANGE, 'topic', { durable: true });
  await ch.assertExchange(DEAD_LETTER_EXCHANGE, 'direct', { durable: true });
}

/**
 * Creates a service queue, its retry delay queues and its dead-letter queue, and
 * binds it to the given routing keys.
 *
 * A failed message is re-published to `<queue>.retry.N`. That queue has no
 * consumer: when the message's TTL runs out RabbitMQ dead-letters it back into
 * the main queue through the default exchange. That gives delayed retries without
 * any plugin. Same layout as the Go and Python services.
 */
export async function declareQueue(
  ch: Channel,
  queue: string,
  bindings: readonly string[],
): Promise<void> {
  await declareExchanges(ch);
  await ch.assertQueue(queue, {
    durable: true,
    arguments: {
      'x-queue-type': 'quorum',
      'x-dead-letter-exchange': DEAD_LETTER_EXCHANGE,
      'x-dead-letter-routing-key': queue,
    },
  });
  const dlq = deadLetterQueue(queue);
  await ch.assertQueue(dlq, { durable: true, arguments: { 'x-queue-type': 'quorum' } });
  await ch.bindQueue(dlq, DEAD_LETTER_EXCHANGE, queue);

  for (const [index, delay] of RETRY_DELAYS_MS.entries()) {
    await ch.assertQueue(retryQueue(queue, index + 1), {
      durable: true,
      arguments: {
        'x-queue-type': 'quorum',
        'x-message-ttl': delay,
        'x-dead-letter-exchange': '',
        'x-dead-letter-routing-key': queue,
      },
    });
  }
  for (const key of bindings) {
    await ch.bindQueue(queue, EVENTS_EXCHANGE, key);
  }
}
