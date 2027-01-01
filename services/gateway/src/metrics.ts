import { Counter, registry } from '@dashly/node-kit';

/** Requests the gateway could not forward because the service was down or too slow. */
export const upstreamFailures = new Counter({
  name: 'dashly_gateway_upstream_failures_total',
  help: 'Requests answered with 503 because an upstream service did not respond.',
  labelNames: ['service'] as const,
  registers: [registry],
});

/** Requests refused for going over a rate limit. */
export const rateLimited = new Counter({
  name: 'dashly_gateway_rate_limited_total',
  help: 'Requests refused with 429, by limit (general or signin).',
  labelNames: ['limit'] as const,
  registers: [registry],
});

/** Requests refused at the edge before reaching any service. */
export const authRejections = new Counter({
  name: 'dashly_gateway_auth_rejections_total',
  help: 'Requests refused at the edge, by reason (missing_token, invalid_token, forbidden).',
  labelNames: ['reason'] as const,
  registers: [registry],
});
