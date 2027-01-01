import { describe, expect, it } from 'vitest';
import {
  deriveInfrastructure,
  infrastructureOf,
  readinessToHealth,
} from '../src/admin/health-summary.js';

describe('readinessToHealth', () => {
  it('is up when the service is ready', () => {
    const health = readinessToHealth(
      'order',
      {
        httpStatus: 200,
        body: {
          status: 'up',
          version: '1.4.0',
          checks: { database: { status: 'up', latencyMs: 3 } },
        },
      },
      12,
    );
    expect(health).toEqual({
      name: 'order',
      status: 'up',
      latencyMs: 12,
      version: '1.4.0',
      checks: { database: { status: 'up', latencyMs: 3 } },
    });
  });

  it('is degraded when the service answers but a dependency is down', () => {
    const health = readinessToHealth(
      'order',
      {
        httpStatus: 503,
        body: { status: 'down', checks: { rabbitmq: { status: 'down', error: 'closed' } } },
      },
      5,
    );
    expect(health).toMatchObject({
      status: 'degraded',
      version: null,
      checks: { rabbitmq: { status: 'down', error: 'closed' } },
    });
  });

  it('is down when the service does not answer or answers garbage', () => {
    expect(readinessToHealth('order', null, 2000).status).toBe('down');
    expect(readinessToHealth('order', { httpStatus: 502, body: undefined }, 1).status).toBe('down');
  });
});

describe('infrastructureOf', () => {
  it.each([
    ['database', 'postgres'],
    ['postgres', 'postgres'],
    ['db', 'postgres'],
    ['rabbitmq', 'rabbitmq'],
    ['amqp', 'rabbitmq'],
    ['redis', 'redis'],
    ['jwks', null],
  ])('%s → %s', (name, kind) => {
    expect(infrastructureOf(name)).toBe(kind);
  });
});

describe('deriveInfrastructure', () => {
  const service = (name: string, checks: Record<string, 'up' | 'down'>) => ({
    name,
    status: 'up' as const,
    latencyMs: 1,
    version: null,
    checks: Object.fromEntries(Object.entries(checks).map(([k, status]) => [k, { status }])),
  });

  it('combines what each service reports', () => {
    const infra = deriveInfrastructure(
      [
        service('order', { database: 'up', rabbitmq: 'up' }),
        service('payment', { database: 'up', rabbitmq: 'down' }),
      ],
      'up',
    );
    expect(infra).toEqual({
      postgres: { status: 'up', reportedBy: ['order', 'payment'] },
      rabbitmq: { status: 'degraded', reportedBy: ['order', 'payment'] },
      redis: { status: 'up', reportedBy: ['gateway'] },
    });
  });

  it('is unknown when nobody reports a dependency, and down when everybody fails it', () => {
    const infra = deriveInfrastructure([service('order', { db: 'down' })], 'down');
    expect(infra.postgres.status).toBe('down');
    expect(infra.rabbitmq).toEqual({ status: 'unknown', reportedBy: [] });
    expect(infra.redis.status).toBe('down');
  });
});
