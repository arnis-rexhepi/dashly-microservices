import { generateKeyPairSync, sign } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Signs access tokens like the auth service does, and serves the matching JWKS. */
export interface TokenFactory {
  jwksUrl: string;
  token(claims?: { sub?: string; role?: string; expiresIn?: number }): string;
  close(): Promise<void>;
}

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Starts a JWKS server on a free port with a fresh Ed25519 key. */
export async function startTokenFactory(): Promise<TokenFactory> {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'EdDSA', use: 'sig' };
  const server: Server = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    jwksUrl: `http://127.0.0.1:${port}/.well-known/jwks.json`,
    token({ sub = 'user-1', role = 'customer', expiresIn = 300 } = {}) {
      const now = Math.floor(Date.now() / 1000);
      const header = b64({ alg: 'EdDSA', kid: 'test-key', typ: 'JWT' });
      const payload = b64({
        sub,
        role,
        email: `${sub}@example.com`,
        name: 'Test User',
        iss: 'dashly-auth',
        aud: 'dashly',
        iat: now,
        exp: now + expiresIn,
      });
      const signature = sign(null, Buffer.from(`${header}.${payload}`), privateKey).toString(
        'base64url',
      );
      return `${header}.${payload}.${signature}`;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
