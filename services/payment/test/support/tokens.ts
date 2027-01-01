import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TOKEN_AUDIENCE, TOKEN_ISSUER, type Role } from '@dashly/node-kit';

/**
 * A stand-in for the auth service: serves a JWKS and signs EdDSA access tokens with
 * the matching private key, so route tests exercise the real TokenVerifier.
 */
export class TestIssuer {
  private readonly privateKey: KeyObject;
  private readonly server: Server;
  jwksUrl = '';

  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    this.privateKey = privateKey;
    const jwk = {
      ...publicKey.export({ format: 'jwk' }),
      kid: 'test-key',
      alg: 'EdDSA',
      use: 'sig',
    };
    this.server = createServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ keys: [jwk] }));
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.jwksUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/.well-known/jwks.json`;
  }

  stop(): void {
    this.server.close();
  }

  /** A signed access token for the given user, valid for five minutes. */
  token(userId: string, role: Role): string {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'EdDSA', kid: 'test-key', typ: 'JWT' };
    const claims = {
      sub: userId,
      email: `${role}@dashly.test`,
      name: 'Test User',
      role,
      iss: TOKEN_ISSUER,
      aud: TOKEN_AUDIENCE,
      iat: now,
      exp: now + 300,
    };
    const unsigned = `${encode(header)}.${encode(claims)}`;
    const signature = sign(null, Buffer.from(unsigned), this.privateKey).toString('base64url');
    return `${unsigned}.${signature}`;
  }

  /** `Authorization` header for the given user. */
  bearer(userId: string, role: Role): Record<string, string> {
    return { authorization: `Bearer ${this.token(userId, role)}` };
  }
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}
