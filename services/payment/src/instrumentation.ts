import { startTelemetry } from '@dashly/node-kit/telemetry';

// Loaded with `node --import` before main.ts, so tracing patches http, pg and
// Fastify before any of them is imported.
export const telemetry = startTelemetry('payment');
