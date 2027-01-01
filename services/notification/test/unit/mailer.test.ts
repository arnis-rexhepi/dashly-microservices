import { describe, expect, it } from 'vitest';
import { classifyResendError, createMailer } from '../../src/email/mailer.js';

describe('classifyResendError', () => {
  it('retries what waiting can fix', () => {
    expect(classifyResendError('rate_limit_exceeded', 429)).toBe('retry');
    expect(classifyResendError('internal_server_error', 500)).toBe('retry');
    expect(classifyResendError('application_error', null)).toBe('retry');
    expect(classifyResendError('concurrent_idempotent_requests', 409)).toBe('retry');
  });

  it('gives up on requests that are wrong', () => {
    expect(classifyResendError('validation_error', 422)).toBe('permanent');
    expect(classifyResendError('invalid_api_key', 403)).toBe('permanent');
    expect(classifyResendError('invalid_from_address', 422)).toBe('permanent');
  });

  it('treats a reused idempotency key as already sent', () => {
    expect(classifyResendError('invalid_idempotent_request', 409)).toBe('already_sent');
  });
});

describe('createMailer', () => {
  it('uses Resend only when an API key is set', async () => {
    const smtp = createMailer({ smtpUrl: 'smtp://localhost:1025', from: 'Dashly <a@b.c>' });
    const resend = createMailer({
      resendApiKey: 're_test_123',
      smtpUrl: 'smtp://localhost:1025',
      from: 'Dashly <a@b.c>',
    });
    expect(smtp.provider).toBe('smtp');
    expect(resend.provider).toBe('resend');
    await smtp.close();
    await resend.close();
  });
});
