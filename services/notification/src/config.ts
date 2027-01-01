import {
  amqpUrl,
  baseConfigSchema,
  databaseUrl,
  jwksUrl,
  loadConfig,
  optionalSecret,
} from '@dashly/node-kit';
import { z } from 'zod';

/** Every setting the notification service reads, checked once at startup. */
export const configSchema = baseConfigSchema.extend({
  PORT: z.coerce.number().int().positive().default(8086),
  DATABASE_URL: databaseUrl,
  RABBITMQ_URL: amqpUrl,
  AUTH_JWKS_URL: jwksUrl,
  // SMTP is the fallback transport: Mailpit in development, any relay in production.
  SMTP_URL: z.url().default('smtp://localhost:1025'),
  // When set, emails go through Resend instead of SMTP.
  RESEND_API_KEY: optionalSecret,
  EMAIL_FROM: z.string().min(3).default('Dashly <orders@dashly.test>'),
  // Base of every link in an email, for example https://dashly.app.
  PUBLIC_WEB_URL: z.url().default('http://localhost:3000'),
});

export type Config = z.infer<typeof configSchema>;

/** Reads and validates process.env. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return loadConfig(configSchema, env);
}
