import {
  createParamDecorator,
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError, type AccessTokenVerifier, type AuthUser, type Role } from '@dashly/node-kit';
import type { FastifyRequest } from 'fastify';
import { TOKEN_VERIFIER } from './tokens.js';

/** What the guard needs from node-kit's TokenVerifier; tests pass a fake. */
export type RequestVerifier = Pick<AccessTokenVerifier, 'fromRequest'>;

const ROLES_KEY = 'dashly:roles';
const PUBLIC_KEY = 'dashly:public';

/** Only signed-in users with one of these roles may call the route or controller. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/** Anyone may call the route, signed in or not. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/**
 * Checks the access token on every route. Routes are private by default: a route
 * without `@Public()` needs a valid token, and `@Roles(...)` narrows who may call it.
 * The gateway already checked the token; this check again is defence in depth.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly verifier: RequestVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const user = await this.verifier.fromRequest(request);
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (roles && !roles.includes(user.role)) throw AppError.forbidden();
    request.user = user;
    return true;
  }
}

/** The signed-in caller on a guarded route. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthUser => {
    const user = context.switchToHttp().getRequest<FastifyRequest>().user;
    if (!user) throw AppError.unauthorized();
    return user;
  },
);
