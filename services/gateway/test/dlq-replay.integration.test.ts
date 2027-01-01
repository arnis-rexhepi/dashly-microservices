import { createLogger } from '@dashly/node-kit';
import { connect, type Channel, type ChannelModel } from 'amqplib';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { replayDeadLetters } from '../src/admin/dlq-replay.js';

const url = process.env.RABBITMQ_URL;

describe.skipIf(!url)('DLQ replay against RabbitMQ', () => {
  const queue = `gateway-test-${randomUUID()}.events`;
  const dlq = `${queue}.dlq`;
  let model: ChannelModel;
  let channel: Channel;

  beforeAll(async () => {
    model = await connect(url ?? '');
    channel = await model.createChannel();
    // Quorum queues like the real ones (RabbitMQ 4 no longer allows transient shared queues).
    const quorum = { durable: true, arguments: { 'x-queue-type': 'quorum' } };
    await channel.assertQueue(queue, quorum);
    await channel.assertQueue(dlq, quorum);
    for (let i = 1; i <= 3; i += 1) {
      const envelope = { id: randomUUID(), type: 'order.created', version: 1, data: { n: i } };
      channel.sendToQueue(dlq, Buffer.from(JSON.stringify(envelope)), {
        messageId: envelope.id,
        contentType: 'application/json',
        persistent: true,
        headers: {
          'x-retry-count': 3,
          'x-last-error': `failure ${i}`,
          'x-failed-at': '2026-12-21T10:00:00.000Z',
          'x-original-routing-key': 'order.created.v1',
        },
      });
    }
    // Let the broker take the messages before the test reads queue depths.
    await channel.checkQueue(dlq);
  });

  afterAll(async () => {
    await channel.deleteQueue(queue);
    await channel.deleteQueue(dlq);
    await model.close();
  });

  it('moves messages back with a fresh retry count and the previous error', async () => {
    const logger = createLogger('gateway-test', 'fatal');
    await expect(replayDeadLetters({ url: url ?? '', dlq, limit: 2, logger })).resolves.toEqual({
      replayed: 2,
    });

    // Quorum queues apply acks through Raft, so their counts settle a moment later.
    await expect
      .poll(async () => (await channel.checkQueue(dlq)).messageCount, { timeout: 3_000 })
      .toBe(1);
    await expect
      .poll(async () => (await channel.checkQueue(queue)).messageCount, { timeout: 3_000 })
      .toBe(2);

    const message = await channel.get(queue, { noAck: true });
    if (message === false) throw new Error('expected a replayed message');
    expect(message.properties.headers).toMatchObject({
      'x-retry-count': 0,
      'x-previous-error': 'failure 1',
      'x-original-routing-key': 'order.created.v1',
    });
    expect(message.properties.headers).not.toHaveProperty('x-last-error');
    expect(message.properties.messageId).toBeTypeOf('string');
    expect(JSON.parse(message.content.toString())).toMatchObject({
      type: 'order.created',
      data: { n: 1 },
    });
  });

  it('answers 404 when the queue does not exist', async () => {
    const logger = createLogger('gateway-test', 'fatal');
    await expect(
      replayDeadLetters({ url: url ?? '', dlq: `missing-${randomUUID()}.dlq`, limit: 1, logger }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
