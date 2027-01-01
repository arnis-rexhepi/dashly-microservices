import { randomUUID } from 'node:crypto';
import { connect } from 'amqplib';
import { getValidator } from '@dashly/contracts';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import {
  PermanentError,
  RabbitClient,
  UnroutableError,
  deadLetterQueue,
  retryQueue,
  RETRY_DELAYS_MS,
} from '../src/index.js';

// Runs against a real broker: `docker compose up -d rabbitmq`, then
// RABBITMQ_URL=amqp://dashly:dashly-dev@localhost:5672 pnpm test
const url = process.env.RABBITMQ_URL;

function envelope() {
  return {
    id: randomUUID(),
    type: 'restaurant.order_ready',
    version: 1,
    source: 'test',
    occurredAt: new Date().toISOString(),
    data: { orderId: randomUUID(), restaurantId: randomUUID() },
  };
}

describe.skipIf(!url)('RabbitClient against RabbitMQ', () => {
  it(
    'reports a message no queue receives instead of silently dropping it',
    { timeout: 10_000 },
    async () => {
      const client = new RabbitClient({
        url: url!,
        name: 'node-kit-test',
        validator: getValidator(),
        logger: pino({ level: 'silent' }),
      });
      await client.start();
      await waitFor(() => client.assertHealthy());
      // A private exchange: on dashly.events a running notification service binds
      // every key, so nothing there is ever unroutable.
      const conn = await connect(url!);
      const ch = await conn.createChannel();
      const exchange = `test.${randomUUID().slice(0, 8)}`;
      await ch.assertExchange(exchange, 'topic', { autoDelete: true });
      const key = 'test.unbound';
      const send = (id: string) =>
        client.publish({
          exchange,
          routingKey: key,
          messageId: id,
          type: 't',
          body: Buffer.from('{}'),
          headers: {},
        });

      await expect(send(randomUUID())).rejects.toBeInstanceOf(UnroutableError);

      const { queue } = await ch.assertQueue('', { exclusive: true, autoDelete: true });
      await ch.bindQueue(queue, exchange, key);
      await expect(send(randomUUID())).resolves.toBeUndefined();

      await conn.close();
      await client.close();
    },
  );

  it(
    'retries a failing message through the delay queue, then parks it in the DLQ',
    { timeout: 20_000 },
    async () => {
      const queue = `test.${randomUUID().slice(0, 8)}`;
      const key = `test.${queue}.v1`;
      const attempts: number[] = [];
      let firstSucceededAfterRetry: (() => void) | undefined;
      const retried = new Promise<void>((resolve) => (firstSucceededAfterRetry = resolve));

      const client = new RabbitClient({
        url: url!,
        name: 'node-kit-test',
        validator: getValidator(),
        logger: pino({ level: 'silent' }),
      });
      const ids = { flaky: '', poison: '' };
      client.addConsumer({
        queue,
        bindings: [key],
        handler: ({ envelope: env, attempt }) => {
          if (env.id === ids.poison) return Promise.reject(new PermanentError('cannot ever work'));
          attempts.push(attempt);
          if (attempt === 0) return Promise.reject(new Error('temporary glitch'));
          firstSucceededAfterRetry?.();
          return Promise.resolve();
        },
      });
      await client.start();
      await waitFor(() => client.assertHealthy());

      const flaky = envelope();
      const poison = envelope();
      ids.flaky = flaky.id;
      ids.poison = poison.id;
      for (const msg of [flaky, poison]) {
        await client.publish({
          exchange: 'dashly.events',
          routingKey: key,
          messageId: msg.id,
          type: msg.type,
          body: Buffer.from(JSON.stringify(msg)),
          headers: {},
        });
      }

      await retried;
      expect(attempts).toEqual([0, 1]);
      expect(RETRY_DELAYS_MS[0]).toBe(1000);

      const conn = await connect(url!);
      const ch = await conn.createChannel();
      const dead = await waitFor(async () => {
        const m = await ch.get(deadLetterQueue(queue), { noAck: true });
        if (!m) throw new Error('not yet');
        return m;
      });
      expect(JSON.parse(dead.content.toString()).id).toBe(poison.id);
      expect(dead.properties.headers?.['x-last-error']).toBe('cannot ever work');

      await client.close();
      for (const q of [
        queue,
        deadLetterQueue(queue),
        ...RETRY_DELAYS_MS.map((_, i) => retryQueue(queue, i + 1)),
      ]) {
        await ch.deleteQueue(q);
      }
      await conn.close();
    },
  );
});

async function waitFor<T>(fn: () => Promise<T>, timeoutMs = 10_000): Promise<T> {
  const started = Date.now();
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (Date.now() - started > timeoutMs) throw err;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}
