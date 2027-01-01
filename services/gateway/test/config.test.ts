import { describe, expect, it } from 'vitest';
import { serviceUrls } from '../src/config.js';
import { testConfig } from './helpers/app.js';

describe('config', () => {
  it('splits CORS origins and drops trailing slashes', () => {
    expect(
      testConfig({ CORS_ORIGINS: 'http://localhost:3000/, https://dashly.app' }).CORS_ORIGINS,
    ).toEqual(['http://localhost:3000', 'https://dashly.app']);
  });

  it('rejects an origin that is not a URL', () => {
    expect(() => testConfig({ CORS_ORIGINS: 'dashly.app' })).toThrow();
  });

  it('reads TRUST_PROXY as a flag, a hop count or a list of addresses', () => {
    expect(testConfig({}).TRUST_PROXY).toBe(false);
    expect(testConfig({ TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
    expect(testConfig({ TRUST_PROXY: '10.0.0.0/8' }).TRUST_PROXY).toBe('10.0.0.0/8');
    const hops = testConfig({ TRUST_PROXY: '1' }).TRUST_PROXY as (
      address: string,
      hop: number,
    ) => boolean;
    expect(hops('10.0.0.1', 0)).toBe(true);
    expect(hops('10.0.0.1', 1)).toBe(false);
  });

  it('trims trailing slashes from service URLs', () => {
    expect(serviceUrls(testConfig({ ORDER_URL: 'http://order:8083/' })).order).toBe(
      'http://order:8083',
    );
  });
});
