import { startTelemetry } from '@dashly/node-kit/telemetry';

// Loaded with `node --import` before main.ts, so HTTP and Postgres are patched for
// tracing before any of them is imported. main.ts flushes the traces on shutdown.
export const telemetry = startTelemetry('notification');
