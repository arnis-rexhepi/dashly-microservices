import type { EventEnvelope } from '@dashly/contracts';
import type { Logger } from '@dashly/node-kit';
import { emailsSent } from '../metrics.js';
import type { ClaimResult } from './email-log.js';
import type { Mailer } from './mailer.js';
import { planEmail, type EmailDirectory } from './planner.js';
import type { TemplateContext, TemplateName } from './types.js';

/** The part of the email log the notifier needs; `EmailLog` implements it. */
export interface EmailLogStore {
  claim(messageId: string, template: TemplateName, recipient: string): Promise<ClaimResult>;
  markSent(
    messageId: string,
    template: TemplateName,
    providerMessageId: string | null,
  ): Promise<void>;
  markFailed(messageId: string, template: TemplateName, error: string): Promise<void>;
}

export interface EmailNotifierDeps {
  directory: EmailDirectory;
  log: EmailLogStore;
  mailer: Mailer;
  context: TemplateContext;
  logger: Logger;
}

/** Thrown when another worker is sending the same email right now; the retry finds it sent. */
export class EmailInProgressError extends Error {
  constructor(template: TemplateName) {
    super(`the ${template} email is being sent by another worker`);
    this.name = 'EmailInProgressError';
  }
}

/**
 * Sends the email an event calls for, at most once per message. Errors are
 * rethrown so the queue retries the message; a sent email is never sent again.
 */
export class EmailNotifier {
  constructor(private readonly deps: EmailNotifierDeps) {}

  async handle(envelope: EventEnvelope): Promise<void> {
    const { directory, log, mailer, context, logger } = this.deps;
    const planned = await planEmail(envelope, directory, context);
    if (!planned) return;

    const { template, to, content } = planned;
    const claim = await log.claim(envelope.id, template, to);
    if (claim === 'already_sent') {
      logger.info({ template, messageId: envelope.id }, 'email already sent, skipping');
      return;
    }
    if (claim === 'in_progress') throw new EmailInProgressError(template);

    try {
      const { providerMessageId } = await mailer.send({
        to,
        ...content,
        idempotencyKey: `${envelope.id}:${template}`,
      });
      await log.markSent(envelope.id, template, providerMessageId);
      emailsSent.inc({ template, result: 'sent' });
      logger.info(
        { template, messageId: envelope.id, provider: mailer.provider, providerMessageId },
        'email sent',
      );
    } catch (error) {
      emailsSent.inc({ template, result: 'failed' });
      const message = error instanceof Error ? error.message : String(error);
      await log.markFailed(envelope.id, template, message).catch((err: unknown) => {
        logger.warn({ err, template }, 'could not record the failed email');
      });
      throw error;
    }
  }
}
