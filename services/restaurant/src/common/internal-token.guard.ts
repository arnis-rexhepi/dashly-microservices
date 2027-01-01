import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { AppError } from '@dashly/node-kit';
import type { FastifyRequest } from 'fastify';
import { INTERNAL_TOKEN } from './tokens.js';

/** The header other Dashly services send the shared internal key in. */
export const INTERNAL_TOKEN_HEADER = 'x-internal-token';

/** Hashing both sides first gives equal-length buffers, so the compare can be constant-time. */
const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Lets a request through only if it carries the shared internal key. Used on
 * routes meant for other services, so nothing else on the network can call them
 * even if the gateway is bypassed.
 */
@Injectable()
export class InternalTokenGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor(@Inject(INTERNAL_TOKEN) token: string) {
    this.expected = digest(token);
  }

  canActivate(context: ExecutionContext): boolean {
    const sent = context.switchToHttp().getRequest<FastifyRequest>().headers[INTERNAL_TOKEN_HEADER];
    if (typeof sent !== 'string' || !timingSafeEqual(digest(sent), this.expected)) {
      throw AppError.unauthorized('This route is only for Dashly services.');
    }
    return true;
  }
}
