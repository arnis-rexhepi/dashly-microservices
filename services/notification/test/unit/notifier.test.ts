import { describe, expect, it } from 'vitest';
import type { ClaimResult } from '../../src/email/email-log.js';
import type { Mailer, OutgoingEmail } from '../../src/email/mailer.js';
import {
  EmailInProgressError,
  EmailNotifier,
  type EmailLogStore,
} from '../../src/email/notifier.js';
import type { TemplateName } from '../../src/email/types.js';
import { example, FakeDirectory, silentLogger } from '../helpers.js';

class MemoryLog implements EmailLogStore {
  readonly rows = new Map<string, { status: 'sending' | 'sent' | 'failed'; error?: string }>();

  claim(messageId: string, template: TemplateName): Promise<ClaimResult> {
    const key = `${messageId}:${template}`;
    const row = this.rows.get(key);
    if (row?.status === 'sent') return Promise.resolve('already_sent');
    if (row?.status === 'sending') return Promise.resolve('in_progress');
    this.rows.set(key, { status: 'sending' });
    return Promise.resolve('claimed');
  }
  markSent(messageId: string, template: TemplateName): Promise<void> {
    this.rows.set(`${messageId}:${template}`, { status: 'sent' });
    return Promise.resolve();
  }
  markFailed(messageId: string, template: TemplateName, error: string): Promise<void> {
    this.rows.set(`${messageId}:${template}`, { status: 'failed', error });
    return Promise.resolve();
  }
}

class RecordingMailer implements Mailer {
  readonly provider = 'smtp';
  readonly sent: OutgoingEmail[] = [];
  failNext = false;

  send(email: OutgoingEmail): Promise<{ providerMessageId: string | null }> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('smtp is down'));
    }
    this.sent.push(email);
    return Promise.resolve({ providerMessageId: `<${this.sent.length}@test>` });
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

function setup() {
  const log = new MemoryLog();
  const mailer = new RecordingMailer();
  const notifier = new EmailNotifier({
    directory: FakeDirectory.withExampleOrder(),
    log,
    mailer,
    context: { webUrl: 'http://localhost:3000' },
    logger: silentLogger,
  });
  return { log, mailer, notifier };
}

describe('EmailNotifier', () => {
  it('sends an email once even when the message is delivered twice', async () => {
    const { mailer, notifier } = setup();
    const event = example('order.paid');
    await notifier.handle(event);
    await notifier.handle(event);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({
      to: 'arta@example.com',
      idempotencyKey: `${event.id}:order_confirmed`,
    });
  });

  it('records a failure and sends on the next attempt', async () => {
    const { log, mailer, notifier } = setup();
    const event = example('delivery.delivered');
    mailer.failNext = true;
    await expect(notifier.handle(event)).rejects.toThrow('smtp is down');
    expect(log.rows.get(`${event.id}:order_delivered`)).toEqual({
      status: 'failed',
      error: 'smtp is down',
    });

    await notifier.handle(event);
    expect(mailer.sent).toHaveLength(1);
    expect(log.rows.get(`${event.id}:order_delivered`)?.status).toBe('sent');
  });

  it('backs off while another worker is sending the same email', async () => {
    const { log, mailer, notifier } = setup();
    const event = example('payment.refunded');
    log.rows.set(`${event.id}:refund_issued`, { status: 'sending' });
    await expect(notifier.handle(event)).rejects.toBeInstanceOf(EmailInProgressError);
    expect(mailer.sent).toHaveLength(0);
  });

  it('ignores events without an email', async () => {
    const { log, mailer, notifier } = setup();
    await notifier.handle(example('order.status_changed'));
    expect(mailer.sent).toHaveLength(0);
    expect(log.rows.size).toBe(0);
  });
});
