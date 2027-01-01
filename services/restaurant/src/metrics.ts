import { Counter, registry } from '@dashly/node-kit';

/** Orders the restaurant answered, by action: accepted, rejected or ready. */
export const boardActions = new Counter({
  name: 'dashly_restaurant_orders_total',
  help: 'Order board actions taken by restaurants.',
  labelNames: ['action'] as const,
  registers: [registry],
});

/** Public response cache lookups: hit, miss or error (Redis unavailable). */
export const cacheLookups = new Counter({
  name: 'dashly_restaurant_cache_hits_total',
  help: 'Response cache lookups by result.',
  labelNames: ['result'] as const,
  registers: [registry],
});
