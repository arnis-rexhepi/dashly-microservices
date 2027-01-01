import { randomUUID } from 'node:crypto';
import { context } from '@opentelemetry/api';
import {
  routingKey,
  type EventEnvelope,
  type EventMap,
  type EventType,
  type EventValidator,
} from '@dashly/contracts';
import { HEADER_REQUEST_ID } from '../messaging/topology.js';
import { injectTraceHeaders } from '../messaging/rabbit.js';
import { outbox } from './schema.js';

/** Anything that can insert rows: a Drizzle database or transaction. */
export interface Inserter {
  insert(table: typeof outbox): { values(row: typeof outbox.$inferInsert): PromiseLike<unknown> };
}

/** Options for one event. */
export interface EnqueueOptions {
  correlationId?: string | undefined;
  /** Request id of the current HTTP call, so logs downstream can be matched. */
  requestId?: string | undefined;
}

/**
 * Adds events to the outbox. Each event is checked against its schema first, so a
 * broken event fails the request here instead of breaking other services later.
 */
export class OutboxWriter {
  constructor(
    private readonly source: string,
    private readonly validator: EventValidator,
  ) {}

  /** Inserts the event inside the caller's transaction. */
  async enqueue<T extends EventType>(
    tx: Inserter,
    type: T,
    data: EventMap[T],
    options: EnqueueOptions = {},
  ): Promise<EventEnvelope<T>> {
    const envelope: EventEnvelope<T> = {
      id: randomUUID(),
      type,
      version: 1,
      source: this.source,
      occurredAt: new Date().toISOString(),
      ...(options.correlationId ? { correlationId: options.correlationId } : {}),
      data,
    };
    const result = this.validator.validate(envelope);
    if (!result.ok) {
      throw new Error(`event ${type} breaks its contract: ${result.errors.join('; ')}`);
    }

    // Remember the current trace so the relay continues it when it publishes later.
    const headers: Record<string, string> = {};
    injectTraceHeaders(context.active(), headers);
    if (options.requestId) headers[HEADER_REQUEST_ID] = options.requestId;

    await tx.insert(outbox).values({
      id: envelope.id,
      routingKey: routingKey(type),
      payload: envelope,
      headers,
    });
    return envelope;
  }
}
