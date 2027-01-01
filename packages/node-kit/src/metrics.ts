import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

// Services build their own business metrics with these classes and `registry`,
// so every metric ends up on the one /metrics page.
export { Counter, Gauge, Histogram };

/** Every metric of this process. Names match the Go and Python services. */
export const registry = new Registry();
collectDefaultMetrics({ register: registry });

export const httpDuration = new Histogram({
  name: 'http_server_request_duration_seconds',
  help: 'Duration of HTTP requests handled by this service.',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

export const messagesConsumed = new Counter({
  name: 'dashly_messages_consumed_total',
  help: 'Messages taken from RabbitMQ, by routing key and outcome.',
  labelNames: ['routing_key', 'outcome'] as const,
  registers: [registry],
});

export const messageHandleDuration = new Histogram({
  name: 'dashly_message_handle_duration_seconds',
  help: 'Time spent handling one message.',
  labelNames: ['routing_key'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [registry],
});

export const messagesPublished = new Counter({
  name: 'dashly_messages_published_total',
  help: 'Messages published to RabbitMQ, by routing key.',
  labelNames: ['routing_key'] as const,
  registers: [registry],
});

export const outboxPending = new Gauge({
  name: 'dashly_outbox_pending',
  help: 'Events written to the outbox but not yet published.',
  registers: [registry],
});
