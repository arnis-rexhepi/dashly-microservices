import type { Pool } from 'pg';
import type { Logger } from 'pino';
import { DuplicateMessageError } from '../messaging/errors.js';
import type { IncomingMessage } from '../messaging/rabbit.js';
import { processedMessages } from './schema.js';

/** A Drizzle database: anything with `transaction`. */
interface TransactionRunner<Tx> {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/** What `handleOnce` needs from a transaction to record the message id. */
interface InboxTx {
  insert(table: typeof processedMessages): {
    values(row: typeof processedMessages.$inferInsert): {
      onConflictDoNothing(): { returning(): PromiseLike<unknown[]> };
    };
  };
}

/**
 * Runs `fn` in a transaction unless this consumer already processed the message.
 * The message id is recorded in the same transaction as fn's changes, so a crash
 * can never leave one without the other. Throws DuplicateMessageError on repeats,
 * which the consumer acknowledges and counts.
 */
export async function handleOnce<Tx extends InboxTx, T = void>(
  db: TransactionRunner<Tx>,
  consumer: string,
  message: IncomingMessage,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(processedMessages)
      .values({ consumer, messageId: message.envelope.id })
      .onConflictDoNothing()
      .returning();
    if (inserted.length === 0) throw new DuplicateMessageError();
    return fn(tx);
  });
}

export interface InboxCleanupOptions {
  pool: Pick<Pool, 'query'>;
  logger: Logger;
  /** Pause between two clean-ups. */
  intervalMs?: number;
  /** How long a handled message id is remembered. */
  retentionDays?: number;
}

/**
 * Deletes old rows from the inbox table now and then, so it does not grow forever.
 * Every service that consumes messages runs one. Ids are kept for two weeks by
 * default: far longer than any retry, and long enough for an admin to replay a
 * dead-letter queue without a message being handled twice.
 */
export class InboxCleanup {
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: InboxCleanupOptions) {}

  /** Starts cleaning in the background; the timer never keeps the process alive. */
  start(): void {
    this.timer = setInterval(
      () => {
        this.running = this.runOnce();
      },
      this.options.intervalMs ?? 10 * 60_000,
    );
    this.timer.unref();
  }

  /** Stops the timer and waits for a clean-up that is still running. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  /** Deletes the expired rows and returns how many went. Never throws: the next run tries again. */
  async runOnce(): Promise<number> {
    try {
      const { rowCount } = await this.options.pool.query(
        `DELETE FROM processed_messages WHERE processed_at < now() - make_interval(days => $1::int)`,
        [this.options.retentionDays ?? 14],
      );
      return rowCount ?? 0;
    } catch (err) {
      this.options.logger.warn({ err }, 'inbox clean-up failed, will retry');
      return 0;
    }
  }
}
