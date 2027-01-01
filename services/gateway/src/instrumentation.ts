import { startTelemetry } from '@dashly/node-kit/telemetry';

/**
 * Loaded with `node --import` before the app, so the HTTP client and server are
 * patched for tracing before anything uses them. That is what carries the trace
 * context from the browser's request to every upstream service.
 */
export const telemetry = startTelemetry('gateway');
