import { z } from 'zod';

/** A Postgres connection URL, such as `postgres://user:password@host:5432/db`. */
export const databaseUrl = z.url({ protocol: /^postgres(ql)?$/ });

/** A RabbitMQ connection URL, such as `amqp://user:password@host:5672`. */
export const amqpUrl = z.url({ protocol: /^amqps?$/ });

/** The auth service's public keys (JWKS) URL. */
export const jwksUrl = z.url({ protocol: /^https?$/ });

/**
 * An optional secret such as an API key. Docker Compose passes unset keys as empty
 * strings, so an empty (or blank) value means "not set".
 */
export const optionalSecret = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

/** Settings every Node service reads. Services extend this with their own fields. */
export const baseConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  SERVICE_VERSION: z.string().default('dev'),
});

/**
 * Parses process.env with a Zod schema and stops the process with a readable list
 * of problems when a setting is missing or wrong. Failing at startup beats failing
 * on the first request.
 */
export function loadConfig<S extends z.ZodType>(
  schema: S,
  env: NodeJS.ProcessEnv = process.env,
): z.infer<S> {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid configuration:\n${problems}`);
  }
  return result.data;
}
