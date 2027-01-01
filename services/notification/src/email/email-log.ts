import { and, eq, sql } from 'drizzle-orm';
import type { Executor } from '../db/client.js';
import { emailLog } from '../db/schema.js';
import type { TemplateName } from './types.js';

/** Result of trying to take ownership of sending one email. */
export type ClaimResult = 'claimed' | 'already_sent' | 'in_progress';

// A `sending` row older than this belongs to a replica that crashed mid-send, so
// another attempt may take it over.
const STALE_CLAIM = sql`interval '2 minutes'`;

/**
 * Remembers which emails were sent for which message, so a redelivered or retried
 * message never sends the same email twice. The row is claimed before sending,
 * which also stops two replicas from sending at the same moment.
 */
export class EmailLog {
  constructor(private readonly db: Executor) {}

  /**
   * Claims the (message, template) pair. A new pair, an earlier failure or a stale
   * claim is taken; a sent email or a fresh claim by someone else is not.
   */
  async claim(messageId: string, template: TemplateName, recipient: string): Promise<ClaimResult> {
    const claimed = await this.db
      .insert(emailLog)
      .values({ messageId, template, recipient, status: 'sending' })
      .onConflictDoUpdate({
        target: [emailLog.messageId, emailLog.template],
        set: {
          status: 'sending',
          recipient,
          attempts: sql`${emailLog.attempts} + 1`,
          updatedAt: sql`now()`,
        },
        setWhere: sql`${emailLog.status} = 'failed' or (${emailLog.status} = 'sending' and ${emailLog.updatedAt} < now() - ${STALE_CLAIM})`,
      })
      .returning({ status: emailLog.status });
    if (claimed.length > 0) return 'claimed';

    const [row] = await this.db
      .select({ status: emailLog.status })
      .from(emailLog)
      .where(and(eq(emailLog.messageId, messageId), eq(emailLog.template, template)));
    return row?.status === 'sent' ? 'already_sent' : 'in_progress';
  }

  async markSent(
    messageId: string,
    template: TemplateName,
    providerMessageId: string | null,
  ): Promise<void> {
    await this.db
      .update(emailLog)
      .set({
        status: 'sent',
        providerMessageId,
        lastError: null,
        sentAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(emailLog.messageId, messageId), eq(emailLog.template, template)));
  }

  async markFailed(messageId: string, template: TemplateName, error: string): Promise<void> {
    await this.db
      .update(emailLog)
      .set({ status: 'failed', lastError: error.slice(0, 1000), updatedAt: sql`now()` })
      .where(and(eq(emailLog.messageId, messageId), eq(emailLog.template, template)));
  }
}
