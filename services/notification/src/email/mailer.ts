import { PermanentError } from '@dashly/node-kit';
import nodemailer, { type Transporter } from 'nodemailer';
import { Resend } from 'resend';

/** One email ready to leave. */
export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Same key for the same logical email, so a provider can drop a repeat. */
  idempotencyKey: string;
}

/** Sends emails through one provider. Throws PermanentError when retrying cannot help. */
export interface Mailer {
  readonly provider: 'resend' | 'smtp';
  send(email: OutgoingEmail): Promise<{ providerMessageId: string | null }>;
  close(): Promise<void>;
}

/** What to do about an error answer from Resend. */
export type ResendErrorAction = 'already_sent' | 'retry' | 'permanent';

/**
 * Sorts a Resend error. 4xx answers mean the request itself is wrong (bad address,
 * bad key): sending it again cannot help, so the message goes to the dead-letter
 * queue. Rate limits and server errors are worth retrying. A reused idempotency key
 * with a different body means an earlier attempt was already accepted.
 */
export function classifyResendError(name: string, statusCode: number | null): ResendErrorAction {
  if (name === 'invalid_idempotent_request') return 'already_sent';
  if (name === 'concurrent_idempotent_requests') return 'retry';
  if (statusCode === null || statusCode === 429 || statusCode >= 500) return 'retry';
  return statusCode >= 400 ? 'permanent' : 'retry';
}

/** Sends through the Resend API, used in production when RESEND_API_KEY is set. */
export class ResendMailer implements Mailer {
  readonly provider = 'resend';
  private readonly client: Resend;

  constructor(
    apiKey: string,
    private readonly from: string,
  ) {
    this.client = new Resend(apiKey);
  }

  async send(email: OutgoingEmail): Promise<{ providerMessageId: string | null }> {
    const { data, error } = await this.client.emails.send(
      {
        from: this.from,
        to: [email.to],
        subject: email.subject,
        html: email.html,
        text: email.text,
      },
      // Resend remembers this key for a day and will not send the same email twice.
      { idempotencyKey: email.idempotencyKey },
    );
    if (error) {
      const action = classifyResendError(error.name, error.statusCode);
      if (action === 'already_sent') return { providerMessageId: null };
      const message = `resend rejected the email: ${error.name}: ${error.message}`;
      throw action === 'permanent' ? new PermanentError(message) : new Error(message);
    }
    return { providerMessageId: data.id };
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** Sends over SMTP: Mailpit in development, or any SMTP relay. */
export class SmtpMailer implements Mailer {
  readonly provider = 'smtp';
  private readonly transport: Transporter;

  constructor(
    url: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport(url);
  }

  async send(email: OutgoingEmail): Promise<{ providerMessageId: string | null }> {
    try {
      const info = await this.transport.sendMail({
        from: this.from,
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
        // A stable Message-ID lets mail clients spot a repeat of the same email.
        messageId: `<${email.idempotencyKey}@notification.dashly>`,
      });
      return { providerMessageId: typeof info.messageId === 'string' ? info.messageId : null };
    } catch (error) {
      // 5xx SMTP replies (unknown mailbox, rejected sender) will fail the same way again.
      const code = (error as { responseCode?: number }).responseCode;
      if (typeof code === 'number' && code >= 500) {
        throw new PermanentError(`smtp rejected the email with ${code}`, { cause: error });
      }
      throw error;
    }
  }

  close(): Promise<void> {
    this.transport.close();
    return Promise.resolve();
  }
}

/** Picks Resend when an API key is configured, SMTP otherwise. */
export function createMailer(settings: {
  resendApiKey?: string | undefined;
  smtpUrl: string;
  from: string;
}): Mailer {
  return settings.resendApiKey
    ? new ResendMailer(settings.resendApiKey, settings.from)
    : new SmtpMailer(settings.smtpUrl, settings.from);
}
