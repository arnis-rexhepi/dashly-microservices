import { amqpUrl, baseConfigSchema, databaseUrl, jwksUrl, optionalSecret } from '@dashly/node-kit';
import type { z } from 'zod';

/** Settings of the payment service, read from the environment at startup. */
export const configSchema = baseConfigSchema
  .extend({
    DATABASE_URL: databaseUrl,
    RABBITMQ_URL: amqpUrl,
    AUTH_JWKS_URL: jwksUrl,
    STRIPE_SECRET_KEY: optionalSecret,
    STRIPE_PUBLISHABLE_KEY: optionalSecret,
    STRIPE_WEBHOOK_SECRET: optionalSecret,
  })
  .superRefine((config, ctx) => {
    // Dashly only ever runs Stripe in test mode, so a live key is refused outright
    // instead of risking real charges.
    if (config.STRIPE_SECRET_KEY && /^(sk|rk)_live_/.test(config.STRIPE_SECRET_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['STRIPE_SECRET_KEY'],
        message: 'live keys are not allowed, use a test key (sk_test_...)',
      });
    }
    if (config.STRIPE_PUBLISHABLE_KEY?.startsWith('pk_live_')) {
      ctx.addIssue({
        code: 'custom',
        path: ['STRIPE_PUBLISHABLE_KEY'],
        message: 'live keys are not allowed, use a test key (pk_test_...)',
      });
    }
    // The browser needs the publishable key to show Stripe's card form.
    if (config.STRIPE_SECRET_KEY && !config.STRIPE_PUBLISHABLE_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['STRIPE_PUBLISHABLE_KEY'],
        message: 'required when STRIPE_SECRET_KEY is set',
      });
    }
  });

export type Config = z.infer<typeof configSchema>;
