import { loadConfig } from '@dashly/node-kit';
import { describe, expect, it } from 'vitest';
import { configSchema } from '../../src/config.js';

const base = {
  PORT: '8084',
  DATABASE_URL: 'postgres://payment:payment-dev@localhost:5435/payment',
  RABBITMQ_URL: 'amqp://dashly:dashly-dev@localhost:5672',
  AUTH_JWKS_URL: 'http://localhost:8081/.well-known/jwks.json',
};

describe('payment config', () => {
  it('uses the fake provider when Stripe keys are empty strings', () => {
    const config = loadConfig(configSchema, {
      ...base,
      STRIPE_SECRET_KEY: '',
      STRIPE_PUBLISHABLE_KEY: '',
      STRIPE_WEBHOOK_SECRET: '',
    });
    expect(config.STRIPE_SECRET_KEY).toBeUndefined();
    expect(config.STRIPE_WEBHOOK_SECRET).toBeUndefined();
  });

  it('accepts test keys', () => {
    const config = loadConfig(configSchema, {
      ...base,
      STRIPE_SECRET_KEY: 'sk_test_abc',
      STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
    });
    expect(config.STRIPE_SECRET_KEY).toBe('sk_test_abc');
  });

  it('refuses to start with a live secret key', () => {
    expect(() =>
      loadConfig(configSchema, {
        ...base,
        STRIPE_SECRET_KEY: 'sk_live_abc',
        STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
      }),
    ).toThrow(/STRIPE_SECRET_KEY: live keys are not allowed/);
    expect(() =>
      loadConfig(configSchema, {
        ...base,
        STRIPE_SECRET_KEY: 'rk_live_abc',
        STRIPE_PUBLISHABLE_KEY: 'pk_test_abc',
      }),
    ).toThrow(/live keys/);
  });

  it('refuses a live publishable key', () => {
    expect(() =>
      loadConfig(configSchema, {
        ...base,
        STRIPE_SECRET_KEY: 'sk_test_abc',
        STRIPE_PUBLISHABLE_KEY: 'pk_live_abc',
      }),
    ).toThrow(/STRIPE_PUBLISHABLE_KEY: live keys/);
  });

  it('needs the publishable key whenever Stripe is on', () => {
    expect(() => loadConfig(configSchema, { ...base, STRIPE_SECRET_KEY: 'sk_test_abc' })).toThrow(
      /STRIPE_PUBLISHABLE_KEY: required/,
    );
  });
});
