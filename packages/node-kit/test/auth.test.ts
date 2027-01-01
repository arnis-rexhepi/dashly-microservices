import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOKEN_AUDIENCE, TOKEN_ISSUER, TokenVerifier } from '../src/index.js';

let server: Server;
let verifier: TokenVerifier;
let privateKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'EdDSA', use: 'sig' };
  server = createHttpServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  verifier = new TokenVerifier(`http://127.0.0.1:${(server.address() as AddressInfo).port}/jwks`);
});

afterAll(() => {
  server.close();
});

function token(claims: Record<string, unknown>, opts: { aud?: string; exp?: string } = {}) {
  return new SignJWT({ email: 'ana@example.com', name: 'Ana', role: 'customer', ...claims })
    .setProtectedHeader({ alg: 'EdDSA', kid: 'k1' })
    .setSubject('user-1')
    .setIssuer(TOKEN_ISSUER)
    .setAudience(opts.aud ?? TOKEN_AUDIENCE)
    .setExpirationTime(opts.exp ?? '5m')
    .sign(privateKey);
}

describe('TokenVerifier', () => {
  it('accepts a valid token and says when it runs out', async () => {
    const before = Date.now();
    const user = await verifier.verify(await token({}));
    expect(user).toMatchObject({
      id: 'user-1',
      email: 'ana@example.com',
      name: 'Ana',
      role: 'customer',
    });
    // Five minutes from signing, give or take the second `exp` is rounded to.
    const expectedMs = before + 5 * 60_000;
    expect(Math.abs(user.expiresAt.getTime() - expectedMs)).toBeLessThan(2_000);
  });

  it('rejects an unknown role, another audience and an expired token', async () => {
    await expect(verifier.verify(await token({ role: 'superuser' }))).rejects.toMatchObject({
      statusCode: 401,
    });
    await expect(verifier.verify(await token({}, { aud: 'other' }))).rejects.toMatchObject({
      statusCode: 401,
    });
    await expect(verifier.verify(await token({}, { exp: '-1m' }))).rejects.toMatchObject({
      statusCode: 401,
    });
  });
});
