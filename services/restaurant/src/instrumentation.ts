// Loaded with `node --import` before anything else, so OpenTelemetry can patch
// HTTP, Postgres and Redis before those modules are first imported.
import { startTelemetry } from '@dashly/node-kit/telemetry';

export const telemetry = startTelemetry('restaurant');
