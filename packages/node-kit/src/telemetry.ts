import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { startNodeSdk } from '@opentelemetry/sdk-node';

/**
 * Starts OpenTelemetry tracing. Import this module before anything else (see each
 * service's `instrumentation.ts`) so HTTP, Postgres and Redis calls get patched.
 * The exporter endpoint comes from OTEL_EXPORTER_OTLP_ENDPOINT.
 */
export function startTelemetry(service: string): { shutdown: () => Promise<void> } {
  if (process.env.OTEL_SDK_DISABLED === 'true' || !process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    return { shutdown: async () => {} };
  }
  return startNodeSdk({
    resourceAttributes: {
      'service.name': service,
      'service.version': process.env.SERVICE_VERSION ?? 'dev',
    },
    instrumentations: [
      getNodeAutoInstrumentations({
        // Messaging spans are created by our own RabbitMQ client, which keeps the
        // trace of the request that wrote the outbox row. The automatic amqplib
        // spans would start a new, unrelated trace at publish time instead.
        '@opentelemetry/instrumentation-amqplib': { enabled: false },
        // Health probes and metric scrapes run every few seconds and would bury
        // the real traces.
        '@opentelemetry/instrumentation-http': {
          ignoreIncomingRequestHook: (req) => /^\/(health|metrics)/.test(req.url ?? ''),
        },
        // File system and DNS spans add noise without helping anyone debug.
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-dns': { enabled: false },
        '@opentelemetry/instrumentation-net': { enabled: false },
      }),
    ],
  });
}
