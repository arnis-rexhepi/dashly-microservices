import { FastifyAdapter } from '@nestjs/platform-fastify';
import type { FastifyInstance } from 'fastify';

/**
 * Runs Nest on the Fastify app made by node-kit's `createServer`, so this service
 * has the same request ids, request logs, metrics, health checks and error shape
 * as every other Node service.
 *
 * node-kit already installs the 404 and error handlers. Fastify allows only one
 * not-found handler per app, so Nest's attempt to add its own is skipped here.
 * Errors thrown inside Nest routes still go through Nest's exception filter
 * (ErrorFilter), which answers in the same shape.
 */
export class SharedFastifyAdapter extends FastifyAdapter {
  override setNotFoundHandler(): FastifyInstance {
    return this.getInstance<FastifyInstance>();
  }

  override setErrorHandler(): FastifyInstance {
    return this.getInstance<FastifyInstance>();
  }
}
