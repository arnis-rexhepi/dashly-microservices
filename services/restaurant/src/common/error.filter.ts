import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { AppError, errorCodeForStatus, toErrorResponse } from '@dashly/node-kit';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Turns every error thrown in a Nest route into the shared error shape
 * `{ error: { code, message, fields?, requestId } }`, with the same mapping as
 * node-kit's Fastify error handler. Unknown errors are logged and answered with a
 * generic 500, so internals never leak to the caller.
 */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    const { statusCode, body } = toErrorResponse(fromNest(exception), request);
    void reply.code(statusCode).send(body);
  }
}

/** Nest's own client errors (a 404 for an unknown route, say) become AppErrors with Nest's message. */
function fromNest(exception: unknown): unknown {
  if (!(exception instanceof HttpException)) return exception;
  const status = exception.getStatus();
  if (status >= 500) return exception;
  return new AppError(status, errorCodeForStatus(status), messageOf(exception));
}

function messageOf(exception: HttpException): string {
  const response = exception.getResponse();
  if (typeof response === 'string') return response;
  const message = (response as { message?: unknown }).message;
  if (Array.isArray(message)) return message.join('; ');
  return typeof message === 'string' ? message : exception.message;
}
