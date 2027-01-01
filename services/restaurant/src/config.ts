import { resolve } from 'node:path';
import { amqpUrl, baseConfigSchema, databaseUrl, jwksUrl, loadConfig } from '@dashly/node-kit';
import { z } from 'zod';

const flag = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((value) => value === 'true' || value === '1');

/** Settings this service reads from the environment. */
export const configSchema = baseConfigSchema.extend({
  DATABASE_URL: databaseUrl,
  RABBITMQ_URL: amqpUrl,
  REDIS_URL: z.url(),
  AUTH_JWKS_URL: jwksUrl,
  /** Shared key the order service sends with quote requests. Long enough not to guess. */
  INTERNAL_SERVICE_TOKEN: z.string().min(16),
  SEED_DEMO_DATA: flag,
  /** Demo data file. Defaults to the repo's seed/demo-data.json, or the copy bundled in seed/. */
  SEED_FILE: z.string().min(1).optional(),
  /** How long public list and detail responses stay in Redis. */
  CACHE_TTL_SECONDS: z.coerce.number().int().min(1).max(3600).default(30),
  /** Folder for uploaded photos, relative to the working directory unless absolute. */
  MEDIA_DIR: z
    .string()
    .min(1)
    .default('./media')
    .transform((dir) => resolve(dir)),
});

export type Config = z.infer<typeof configSchema>;

/** Reads and checks the settings; stops at startup if one is missing or wrong. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return loadConfig(configSchema, env);
}
