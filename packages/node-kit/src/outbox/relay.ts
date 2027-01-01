import { context, propagation, SpanKind, trace } from '@opentelemetry/api';
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import { messagesPublished, outboxPending } from '../metrics.js';
import type { Publishing } from '../messaging/rabbit.js';
import { EVENTS_EXCHANGE } from '../messaging/topology.js';

const tracer = trace.getTracer('@dashly/node-kit/outbox');

export interface RelayOptions {
  pool: Pool;
  publisher: { publish(p: Publishing): Promise<void> };
  logger: Logger;
  /** Pause when the outbox is empty. */
  intervalMs?: number;
  batchSize?: number;
}

interface OutboxRow {
  id: string;
  routing_key: string;
  payload: { type?: string };
  headers: Record<string, string>;
}

/**
 * Publishes outbox rows in the order they were written and marks them as sent.
 * `FOR UPDATE SKIP LOCKED` lets several replicas run a relay without two of them
 * sending the same row at the same time. Delivery is at-least-once: consumers
 * ignore repeats with `handleOnce`.
 */
export class OutboxRelay {
  private stopped = false;
  private loop?: Promise<void>;
  private lastHousekeeping = 0;

  constructor(private readonly options: RelayOptions) {}

  /** Starts publishing in the background. */
  start(): void {
    this.loop = this.run();
  }

  /** Stops after the current batch and waits for it to finish. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.loop;
  }

  private async run(): Promise<void> {
    const interval = this.options.intervalMs ?? 200;
    while (!this.stopped) {
      let sent = 0;
      try {
        sent = await this.publishBatch();
        if (Date.now() - this.lastHousekeeping > 30_000) await this.housekeeping();
      } catch (err) {
        this.options.logger.warn({ err }, 'outbox publish failed, will retry');
      }
      if (sent === 0) await new Promise((resolve) => setTimeout(resolve, interval));
    }
  }

  private async publishBatch(): Promise<number> {
    const client = await this.options.pool.connect();
    let sent = 0;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<OutboxRow>(
        `SELECT id, routing_key, payload, headers FROM outbox
         WHERE published_at IS NULL
         ORDER BY created_at
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [this.options.batchSize ?? 100],
      );
      for (const row of rows) {
        try {
          await this.publishOne(row);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await client.query(
            'UPDATE outbox SET attempts = attempts + 1, last_error = $2 WHERE id = $1',
            [row.id, message],
          );
          // Stop so later events never overtake this one.
          await client.query('COMMIT');
          throw err;
        }
        await client.query(
          'UPDATE outbox SET published_at = now(), attempts = attempts + 1 WHERE id = $1',
          [row.id],
        );
        sent++;
      }
      await client.query('COMMIT');
      return sent;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private async publishOne(row: OutboxRow): Promise<void> {
    // Continue the trace of the request that created the event.
    const parent = propagation.extract(context.active(), row.headers);
    const span = tracer.startSpan(
      `publish ${row.routing_key}`,
      {
        kind: SpanKind.PRODUCER,
        attributes: {
          'messaging.system': 'rabbitmq',
          'messaging.destination.name': EVENTS_EXCHANGE,
          'messaging.rabbitmq.destination.routing_key': row.routing_key,
          'messaging.message.id': row.id,
        },
      },
      parent,
    );
    try {
      const headers: Record<string, unknown> = { ...row.headers };
      propagation.inject(trace.setSpan(parent, span), headers);
      await this.options.publisher.publish({
        exchange: EVENTS_EXCHANGE,
        routingKey: row.routing_key,
        messageId: row.id,
        type: row.payload.type ?? '',
        body: Buffer.from(JSON.stringify(row.payload)),
        headers,
      });
      messagesPublished.inc({ routing_key: row.routing_key });
    } catch (err) {
      span.recordException(err as Error);
      throw err;
    } finally {
      span.end();
    }
  }

  private async housekeeping(): Promise<void> {
    this.lastHousekeeping = Date.now();
    const { pool } = this.options;
    const { rows } = await pool.query<{ count: string }>(
      'SELECT count(*) FROM outbox WHERE published_at IS NULL',
    );
    outboxPending.set(Number(rows[0]?.count ?? 0));
    // Published rows are only kept a few days, to look into a problem afterwards.
    // The inbox table has its own clean-up job (InboxCleanup).
    await pool.query(`DELETE FROM outbox WHERE published_at < now() - interval '3 days'`);
  }
}
