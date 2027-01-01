import { routingKey, type EventType } from '@dashly/contracts';
import {
  AppError,
  HEADER_FAILED_AT,
  HEADER_LAST_ERROR,
  HEADER_ORIGINAL_ROUTE,
  HEADER_RETRY_COUNT,
  isDeadLetterQueue,
  stripDeathHeaders,
  workQueueOf,
  type Logger,
} from '@dashly/node-kit';
import { connect, type ChannelModel, type GetMessage, type Options } from 'amqplib';

/** Header that keeps the reason of the last failure on a replayed message. */
const HEADER_PREVIOUS_ERROR = 'x-previous-error';

/** The most messages one replay moves, so one click cannot flood a service. */
export const MAX_REPLAY = 100;

/**
 * Headers for a replayed message: a fresh retry budget, the last error kept as
 * `x-previous-error` for whoever investigates next, and RabbitMQ's own death
 * bookkeeping dropped. The original routing key is kept (or rebuilt from the
 * envelope) because the consumer routes on it, not on the queue name.
 */
export function replayHeaders(
  headers: Record<string, unknown>,
  content: Buffer,
): Record<string, unknown> {
  const result = stripDeathHeaders(headers);
  // The broker's delivery count and the failure details describe the old attempts.
  delete result['x-delivery-count'];
  delete result[HEADER_LAST_ERROR];
  delete result[HEADER_FAILED_AT];
  result[HEADER_RETRY_COUNT] = 0;
  if (headers[HEADER_LAST_ERROR] !== undefined)
    result[HEADER_PREVIOUS_ERROR] = headers[HEADER_LAST_ERROR];
  if (result[HEADER_ORIGINAL_ROUTE] === undefined) {
    const route = routingKeyFromEnvelope(content);
    if (route) result[HEADER_ORIGINAL_ROUTE] = route;
  }
  return result;
}

function routingKeyFromEnvelope(content: Buffer): string | null {
  try {
    const envelope = JSON.parse(content.toString('utf8')) as { type?: unknown; version?: unknown };
    if (typeof envelope.type === 'string' && typeof envelope.version === 'number') {
      // An unknown type still gets a key: the consumer then dead-letters it as invalid.
      return routingKey(envelope.type as EventType, envelope.version);
    }
  } catch {
    // Not JSON: the consumer will send it straight back to the DLQ as invalid.
  }
  return null;
}

/** Publish options that keep the message as it was, minus fields that would break a re-publish. */
function publishOptions(message: GetMessage): Options.Publish {
  const p = message.properties;
  // `userId` is checked against the connection's user and `expiration` could drop
  // the message on the way, so neither is copied.
  return {
    contentType: p.contentType as string | undefined,
    contentEncoding: p.contentEncoding as string | undefined,
    deliveryMode: (p.deliveryMode as number | undefined) ?? 2,
    priority: p.priority as number | undefined,
    correlationId: p.correlationId as string | undefined,
    messageId: p.messageId as string | undefined,
    timestamp: p.timestamp as number | undefined,
    type: p.type as string | undefined,
    appId: p.appId as string | undefined,
    headers: replayHeaders(p.headers ?? {}, message.content),
  };
}

/**
 * Moves up to `limit` messages from a dead-letter queue back into its work queue
 * through the default exchange. Each message is acknowledged only after the
 * broker confirmed the copy, so a crash midway can duplicate a message (the
 * consumers' inbox drops it) but never lose one.
 */
export async function replayDeadLetters(options: {
  url: string;
  dlq: string;
  limit: number;
  logger: Logger;
}): Promise<{ replayed: number }> {
  const { dlq, logger } = options;
  const target = isDeadLetterQueue(dlq) ? workQueueOf(dlq) : null;
  if (!target)
    throw AppError.badRequest(
      'not_a_dead_letter_queue',
      'Only dead-letter queues (ending in .dlq) can be replayed.',
    );
  const limit = Math.min(Math.max(1, Math.trunc(options.limit)), MAX_REPLAY);

  let model: ChannelModel;
  try {
    model = await connect(options.url, {
      clientProperties: { connection_name: 'gateway-dlq-replay' },
    });
  } catch (err) {
    logger.warn({ err }, 'could not connect to rabbitmq for a replay');
    throw AppError.unavailable(
      'The message broker is not available right now. Please try again in a moment.',
    );
  }
  model.on('error', (err: Error) =>
    logger.warn({ err }, 'rabbitmq connection error during replay'),
  );

  let replayed = 0;
  try {
    await assertQueuesExist(model, [dlq, target]);
    const channel = await model.createConfirmChannel();
    channel.on('error', (err: Error) =>
      logger.warn({ err }, 'rabbitmq channel error during replay'),
    );

    while (replayed < limit) {
      const message = await channel.get(dlq, { noAck: false });
      if (message === false) break;
      try {
        channel.sendToQueue(target, message.content, publishOptions(message));
        await channel.waitForConfirms();
      } catch (err) {
        // Not acknowledged, so the message stays in the DLQ when the channel closes.
        logger.error(
          { err, dlq, replayed },
          'replay stopped: the broker did not confirm a message',
        );
        if (replayed === 0) {
          throw AppError.unavailable(
            'The message broker did not accept the messages. Nothing was replayed.',
          );
        }
        break;
      }
      channel.ack(message);
      replayed += 1;
    }
    // Acks get no reply. Closing the channel waits for the broker's close-ok,
    // which it only sends after handling every ack before it.
    await channel.close();
    logger.info({ dlq, target, replayed }, 'replayed dead letters');
    return { replayed };
  } finally {
    await model.close().catch(() => undefined);
  }
}

/** Throws a 404 when one of the queues does not exist. A failed check closes its channel, so each gets its own. */
async function assertQueuesExist(model: ChannelModel, queues: string[]): Promise<void> {
  for (const queue of queues) {
    const probe = await model.createChannel();
    probe.on('error', () => undefined);
    try {
      await probe.checkQueue(queue);
      await probe.close();
    } catch {
      throw AppError.notFound(`Queue ${queue}`);
    }
  }
}
