import { registry, type Logger } from '@dashly/node-kit';
import fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from 'fastify';

/**
 * A tiny app that serves `/metrics` on its own port. The gateway's main port is
 * public, and metrics reveal traffic and internals, so Prometheus scrapes this
 * port on the internal network instead.
 */
export function createMetricsServer(logger: Logger): FastifyInstance {
  const loggerInstance: FastifyBaseLogger = logger.child({ component: 'metrics' });
  // Prometheus scrapes every few seconds; a log line per scrape would only be noise.
  const app = fastify({
    loggerInstance,
    logController: new LogController({ disableRequestLogging: true }),
  });
  app.get('/metrics', async (_request, reply) => {
    return reply.type(registry.contentType).send(await registry.metrics());
  });
  return app;
}
