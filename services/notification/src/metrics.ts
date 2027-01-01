import { Counter, Gauge, registry } from '@dashly/node-kit';

/** Open WebSocket connections on this replica. */
export const wsConnections = new Gauge({
  name: 'dashly_ws_connections',
  help: 'WebSocket connections currently open on this replica.',
  registers: [registry],
});

/** Live events written to sockets, counted once per socket. */
export const wsEventsPushed = new Counter({
  name: 'dashly_ws_events_pushed_total',
  help: 'Live events pushed to WebSocket clients, by event type.',
  labelNames: ['type'] as const,
  registers: [registry],
});

/** Transactional emails by template and result (sent or failed). */
export const emailsSent = new Counter({
  name: 'dashly_emails_sent_total',
  help: 'Transactional emails handed to the mail provider, by template and result.',
  labelNames: ['template', 'result'] as const,
  registers: [registry],
});
