import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Context,
} from '@opentelemetry/api';
import {
  connect,
  type Channel,
  type ChannelModel,
  type ConfirmChannel,
  type ConsumeMessage,
  type RecoveringChannelModel,
} from 'amqplib';
import type { EventEnvelope, EventValidator } from '@dashly/contracts';
import type { Logger } from 'pino';
import { messageHandleDuration, messagesConsumed } from '../metrics.js';
import { DuplicateMessageError, PermanentError, UnroutableError } from './errors.js';
import {
  DEAD_LETTER_EXCHANGE,
  EVENTS_EXCHANGE,
  HEADER_FAILED_AT,
  HEADER_LAST_ERROR,
  HEADER_ORIGINAL_ROUTE,
  HEADER_REQUEST_ID,
  HEADER_RETRY_COUNT,
  RETRY_DELAYS_MS,
  declareExchanges,
  declareQueue,
  retryQueue,
  stripDeathHeaders,
} from './topology.js';

/** A validated message handed to a handler. */
export interface IncomingMessage {
  envelope: EventEnvelope;
  /** 0 on first delivery, growing with every retry. */
  attempt: number;
  /** Request id of the HTTP call that caused this message, for log correlation. */
  requestId?: string;
}

/**
 * Processes one message. Resolve to acknowledge it. Throw DuplicateMessageError
 * when it was handled before, PermanentError when retrying cannot help, or any
 * other error to retry later with backoff.
 */
export type MessageHandler = (message: IncomingMessage) => Promise<void>;

export interface ConsumerSpec {
  queue: string;
  bindings: readonly string[];
  handler: MessageHandler;
  /** Unacknowledged messages in flight; defaults to 16. */
  prefetch?: number;
}

/**
 * A queue that only lives while this process is connected. Every replica gets its
 * own copy of each message, which is what fan-out to WebSocket clients needs.
 * There are no retries: a live update that fails is simply skipped.
 */
export interface LiveSubscriberSpec {
  bindings: readonly string[];
  handler: MessageHandler;
}

export interface Publishing {
  exchange: string;
  routingKey: string;
  messageId: string;
  type: string;
  body: Buffer;
  headers: Record<string, unknown>;
}

const tracer = trace.getTracer('@dashly/node-kit/messaging');

/**
 * One RabbitMQ connection that reconnects by itself (amqplib's recovery mode) and
 * restarts every consumer after a reconnect. Publishing while disconnected
 * rejects; the outbox relay then simply tries again later.
 */
export class RabbitClient {
  private model?: RecoveringChannelModel;
  private publishChannel?: ConfirmChannel;
  // Ids of mandatory messages the broker handed back because no queue took them.
  private readonly returned = new Set<string>();
  private connected = false;
  private readonly consumers: ConsumerSpec[] = [];
  private readonly liveSubscribers: LiveSubscriberSpec[] = [];

  constructor(
    private readonly options: {
      url: string;
      name: string;
      validator: EventValidator;
      logger: Logger;
    },
  ) {}

  /** Registers a durable consumer. Call before `start`. */
  addConsumer(spec: ConsumerSpec): void {
    this.consumers.push(spec);
  }

  /** Registers a per-process live subscriber. Call before `start`. */
  addLiveSubscriber(spec: LiveSubscriberSpec): void {
    this.liveSubscribers.push(spec);
  }

  /** Starts connecting in the background; does not wait for the broker. */
  async start(): Promise<void> {
    const { logger } = this.options;
    this.model = await connect(this.options.url, {
      clientProperties: { connection_name: this.options.name },
      recovery: {
        initialDelay: 500,
        maxDelay: 10_000,
        waitForConnect: false,
        setup: async (model: ChannelModel) => this.setup(model),
      },
    });
    this.model.on('connect', () => {
      this.connected = true;
      logger.info({ consumers: this.consumers.length }, 'connected to rabbitmq');
    });
    this.model.on('disconnect', (err: Error) => {
      this.connected = false;
      this.publishChannel = undefined;
      logger.warn({ err }, 'rabbitmq connection lost, reconnecting');
    });
    this.model.on('error', (err: Error) => logger.warn({ err }, 'rabbitmq error'));
  }

  /** Throws when not connected; used by the readiness check. */
  assertHealthy(): Promise<void> {
    if (!this.connected || !this.publishChannel)
      return Promise.reject(new Error('not connected to rabbitmq'));
    return Promise.resolve();
  }

  /** Closes the connection; consumers stop and unacknowledged messages go back to their queue. */
  async close(): Promise<void> {
    await this.model?.close();
  }

  /**
   * Sends a persistent, mandatory message and resolves once the broker has
   * confirmed it. Rejects with UnroutableError when no queue received it, so the
   * outbox keeps the event and tries again instead of losing it.
   */
  async publish(p: Publishing): Promise<void> {
    const ch = this.publishChannel;
    if (!ch) throw new Error('not connected to rabbitmq');
    await new Promise<void>((resolve, reject) => {
      const settle = (err: unknown) => {
        // RabbitMQ sends basic.return before the confirm of the same message,
        // so by now the 'return' listener has already recorded it.
        const wasReturned = this.returned.delete(p.messageId);
        if (err) reject(err instanceof Error ? err : new Error('broker rejected the message'));
        else if (wasReturned) reject(new UnroutableError(p.routingKey));
        else resolve();
      };
      ch.publish(
        p.exchange,
        p.routingKey,
        p.body,
        {
          persistent: true,
          mandatory: true,
          contentType: 'application/json',
          messageId: p.messageId,
          type: p.type,
          timestamp: Math.floor(Date.now() / 1000),
          headers: p.headers,
        },
        settle,
      );
    });
  }

  private async setup(model: ChannelModel): Promise<void> {
    const pub = await model.createConfirmChannel();
    await declareExchanges(pub);
    pub.on('return', (msg: ConsumeMessage) => {
      const id = msg.properties.messageId as string | undefined;
      if (id) this.returned.add(id);
    });

    for (const spec of this.consumers) {
      const ch = await model.createChannel();
      await declareQueue(ch, spec.queue, spec.bindings);
      await ch.prefetch(spec.prefetch ?? 16);
      await ch.consume(spec.queue, (msg) => {
        if (msg) void this.handle(ch, spec, msg);
      });
    }

    for (const spec of this.liveSubscribers) {
      const ch = await model.createChannel();
      await declareExchanges(ch);
      const { queue } = await ch.assertQueue('', {
        exclusive: true,
        autoDelete: true,
        durable: false,
      });
      for (const key of spec.bindings) await ch.bindQueue(queue, EVENTS_EXCHANGE, key);
      await ch.consume(
        queue,
        (msg) => {
          if (msg) void this.handleLive(spec, msg);
        },
        { noAck: true },
      );
    }

    // Only now report ready: every queue exists and is bound, so nothing
    // published right after startup can miss a consumer of this process.
    this.publishChannel = pub;
  }

  private async handle(ch: Channel, spec: ConsumerSpec, msg: ConsumeMessage): Promise<void> {
    const { logger, validator } = this.options;
    const headers = (msg.properties.headers ?? {}) as Record<string, unknown>;
    const route =
      typeof headers[HEADER_ORIGINAL_ROUTE] === 'string'
        ? headers[HEADER_ORIGINAL_ROUTE]
        : msg.fields.routingKey;
    const parent = propagation.extract(context.active(), stringHeaders(headers));
    const span = tracer.startSpan(
      `process ${route}`,
      {
        kind: SpanKind.CONSUMER,
        attributes: {
          'messaging.system': 'rabbitmq',
          'messaging.destination.name': spec.queue,
          'messaging.rabbitmq.destination.routing_key': route,
          'messaging.message.id': msg.properties.messageId as string,
        },
      },
      parent,
    );
    const endTimer = messageHandleDuration.startTimer({ routing_key: route });

    await context.with(trace.setSpan(parent, span), async () => {
      const log = logger.child({
        routingKey: route,
        messageId: msg.properties.messageId as string,
      });
      try {
        const parsed: unknown = JSON.parse(msg.content.toString('utf8'));
        const result = validator.validate(parsed);
        if (!result.ok) {
          log.error({ errors: result.errors }, 'invalid message');
          await this.moveToDeadLetter(
            ch,
            spec.queue,
            msg,
            route,
            new Error(result.errors.join('; ')),
          );
          messagesConsumed.inc({ routing_key: route, outcome: 'invalid' });
          return;
        }

        const attempt = retryCount(headers);
        try {
          await spec.handler({
            envelope: result.envelope,
            attempt,
            ...(typeof headers[HEADER_REQUEST_ID] === 'string'
              ? { requestId: headers[HEADER_REQUEST_ID] }
              : {}),
          });
          ch.ack(msg);
          messagesConsumed.inc({ routing_key: route, outcome: 'success' });
        } catch (error) {
          const err = error instanceof Error ? error : new Error(String(error));
          if (err instanceof DuplicateMessageError) {
            ch.ack(msg);
            log.info('duplicate message skipped');
            messagesConsumed.inc({ routing_key: route, outcome: 'duplicate' });
          } else if (err instanceof PermanentError || attempt >= RETRY_DELAYS_MS.length) {
            span.recordException(err);
            span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
            log.error({ err, attempt }, 'message failed for good, moving to dead-letter queue');
            await this.moveToDeadLetter(ch, spec.queue, msg, route, err);
            messagesConsumed.inc({ routing_key: route, outcome: 'dead_letter' });
          } else {
            span.recordException(err);
            log.warn(
              { err, attempt: attempt + 1, inMs: RETRY_DELAYS_MS[attempt] },
              'message failed, will retry',
            );
            await this.republish(ch, msg, {
              exchange: '',
              routingKey: retryQueue(spec.queue, attempt + 1),
              headers: {
                ...stripDeathHeaders(headers),
                [HEADER_RETRY_COUNT]: attempt + 1,
                [HEADER_ORIGINAL_ROUTE]: route,
                [HEADER_LAST_ERROR]: err.message.slice(0, 500),
              },
            });
            messagesConsumed.inc({ routing_key: route, outcome: 'retry' });
          }
        }
      } catch (error) {
        // JSON that does not even parse can never succeed.
        const err = error instanceof Error ? error : new Error(String(error));
        log.error({ err }, 'unreadable message');
        await this.moveToDeadLetter(ch, spec.queue, msg, route, err);
        messagesConsumed.inc({ routing_key: route, outcome: 'invalid' });
      } finally {
        endTimer();
        span.end();
      }
    });
  }

  private async handleLive(spec: LiveSubscriberSpec, msg: ConsumeMessage): Promise<void> {
    try {
      const parsed: unknown = JSON.parse(msg.content.toString('utf8'));
      const result = this.options.validator.validate(parsed);
      if (!result.ok) return;
      await spec.handler({ envelope: result.envelope, attempt: 0 });
    } catch (err) {
      this.options.logger.warn({ err, routingKey: msg.fields.routingKey }, 'live update failed');
    }
  }

  private async moveToDeadLetter(
    ch: Channel,
    queue: string,
    msg: ConsumeMessage,
    route: string,
    cause: Error,
  ): Promise<void> {
    const headers = (msg.properties.headers ?? {}) as Record<string, unknown>;
    await this.republish(ch, msg, {
      exchange: DEAD_LETTER_EXCHANGE,
      routingKey: queue,
      headers: {
        ...stripDeathHeaders(headers),
        [HEADER_ORIGINAL_ROUTE]: route,
        [HEADER_LAST_ERROR]: cause.message.slice(0, 500),
        [HEADER_FAILED_AT]: new Date().toISOString(),
      },
    });
  }

  /** Publishes a copy elsewhere, then acks the original; on failure, requeues it so nothing is lost. */
  private async republish(
    ch: Channel,
    msg: ConsumeMessage,
    target: { exchange: string; routingKey: string; headers: Record<string, unknown> },
  ): Promise<void> {
    try {
      await this.publish({
        ...target,
        messageId: msg.properties.messageId as string,
        type: (msg.properties.type as string | undefined) ?? '',
        body: msg.content,
      });
      ch.ack(msg);
    } catch (err) {
      this.options.logger.error({ err }, 'could not move message, requeueing');
      ch.nack(msg, false, true);
    }
  }
}

function retryCount(headers: Record<string, unknown>): number {
  const value = Number(headers[HEADER_RETRY_COUNT] ?? 0);
  return Number.isInteger(value) && value > 0 ? value : 0;
}

function stringHeaders(headers: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter((e): e is [string, string] => typeof e[1] === 'string'),
  );
}

/** Copies the current trace context into a header map, for outgoing messages. */
export function injectTraceHeaders(ctx: Context, headers: Record<string, unknown>): void {
  const carrier: Record<string, string> = {};
  propagation.inject(ctx, carrier);
  Object.assign(headers, carrier);
}
