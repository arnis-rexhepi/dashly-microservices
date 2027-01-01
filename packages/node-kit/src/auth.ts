import type { FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { AppError } from './http/errors.js';

/** Issuer and audience the auth service puts in every access token. */
export const TOKEN_ISSUER = 'dashly-auth';
export const TOKEN_AUDIENCE = 'dashly';

export type Role = 'customer' | 'restaurant' | 'courier' | 'admin';

/** The signed-in caller, taken from a verified access token. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** When the access token runs out; long-lived connections must end by then. */
  expiresAt: Date;
}

/**
 * What services need from TokenVerifier. Code that only uses part of it asks for
 * `Pick<AccessTokenVerifier, ...>`, so tests can pass a small fake.
 */
export interface AccessTokenVerifier {
  verify(token: string): Promise<AuthUser>;
  fromRequest(request: FastifyRequest): Promise<AuthUser>;
  require(...roles: Role[]): preHandlerAsyncHookHandler;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by `requireAuth`; undefined on public routes. */
    user?: AuthUser;
  }
}

const ROLES = new Set<Role>(['customer', 'restaurant', 'courier', 'admin']);

/** Verifies access tokens against the auth service's public keys (JWKS). */
export class TokenVerifier implements AccessTokenVerifier {
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(jwksUrl: string) {
    // jose caches the keys and refetches when it meets an unknown key id, which is
    // how a key rotation reaches this service without a restart.
    this.jwks = createRemoteJWKSet(new URL(jwksUrl), {
      cooldownDuration: 30_000,
      timeoutDuration: 3_000,
    });
  }

  /** Returns the user in the token, or throws a 401 AppError. */
  async verify(token: string): Promise<AuthUser> {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.jwks, {
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE,
        algorithms: ['EdDSA'],
        clockTolerance: 5,
        requiredClaims: ['exp', 'sub'],
      }));
    } catch {
      throw AppError.unauthorized('Your session has expired. Sign in again.');
    }
    const role = payload.role as Role;
    // jose already refused tokens without `exp`; the check keeps the type honest.
    if (!payload.sub || !ROLES.has(role) || payload.exp === undefined)
      throw AppError.unauthorized();
    return {
      id: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
      name: typeof payload.name === 'string' ? payload.name : '',
      role,
      expiresAt: new Date(payload.exp * 1000),
    };
  }

  /** Reads `Authorization: Bearer <token>` and verifies it. */
  async fromRequest(request: FastifyRequest): Promise<AuthUser> {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw AppError.unauthorized();
    return this.verify(header.slice('Bearer '.length));
  }

  /**
   * A Fastify preHandler that only lets signed-in users with one of the given roles
   * through. With no roles, any signed-in user may pass.
   */
  require(...roles: Role[]): preHandlerAsyncHookHandler {
    return async (request) => {
      const user = await this.fromRequest(request);
      if (roles.length > 0 && !roles.includes(user.role)) throw AppError.forbidden();
      request.user = user;
    };
  }
}

/** Returns the signed-in user on a route guarded by `require`, or throws 401. */
export function currentUser(request: FastifyRequest): AuthUser {
  if (!request.user) throw AppError.unauthorized();
  return request.user;
}
