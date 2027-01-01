import { amqpUrl, baseConfigSchema, jwksUrl } from '@dashly/node-kit';
import { z } from 'zod';

/** The services behind the gateway, by the name used in logs, errors and docs. */
export const SERVICE_NAMES = [
  'auth',
  'restaurant',
  'order',
  'payment',
  'delivery',
  'notification',
] as const;
export type ServiceName = (typeof SERVICE_NAMES)[number];

const url = z.url({ protocol: /^https?$/ });

/**
 * TRUST_PROXY follows Fastify's `trustProxy` option: `true`/`false`, a number of
 * proxy hops in front of the gateway, or a comma separated list of trusted proxy
 * addresses. A hop count becomes a function because that is what Fastify's types accept.
 */
const trustProxy = z
  .string()
  .trim()
  .default('false')
  .transform((value): boolean | string | ((address: string, hop: number) => boolean) => {
    if (value === 'true') return true;
    if (value === 'false' || value === '') return false;
    if (/^\d+$/.test(value)) {
      const hops = Number(value);
      return (_address, hop) => hop < hops;
    }
    return value;
  });

const origins = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim().replace(/\/$/, ''))
      .filter(Boolean),
  )
  .pipe(z.array(z.url({ protocol: /^https?$/ })));

/** Every setting the gateway reads from the environment. */
export const configSchema = baseConfigSchema.extend({
  METRICS_PORT: z.coerce.number().int().positive().default(9091),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  AUTH_JWKS_URL: jwksUrl,
  CORS_ORIGINS: origins,
  TRUST_PROXY: trustProxy,
  AUTH_URL: url,
  RESTAURANT_URL: url,
  ORDER_URL: url,
  PAYMENT_URL: url,
  DELIVERY_URL: url,
  NOTIFICATION_URL: url,
  RABBITMQ_URL: amqpUrl,
  RABBITMQ_MANAGEMENT_URL: url,
  RABBITMQ_USER: z.string().min(1),
  RABBITMQ_PASSWORD: z.string().min(1),
  PROMETHEUS_URL: url,
});

export type Config = z.infer<typeof configSchema>;

/** Base URL of each upstream service, taken from the config. */
export type ServiceUrls = Record<ServiceName, string>;

/** Picks the upstream base URLs out of the config, without trailing slashes. */
export function serviceUrls(config: Config): ServiceUrls {
  const trim = (value: string) => value.replace(/\/+$/, '');
  return {
    auth: trim(config.AUTH_URL),
    restaurant: trim(config.RESTAURANT_URL),
    order: trim(config.ORDER_URL),
    payment: trim(config.PAYMENT_URL),
    delivery: trim(config.DELIVERY_URL),
    notification: trim(config.NOTIFICATION_URL),
  };
}
