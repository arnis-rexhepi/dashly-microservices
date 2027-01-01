import { describe, expect, it } from 'vitest';
import { buildMetricsSummary, type QueryResults } from '../src/admin/metrics-summary.js';
import { byLabel, parseVector, total } from '../src/admin/prometheus.js';

const sample = (metric: Record<string, string>, value: string) => ({
  metric,
  value: [1797888171.3, value],
});

describe('parseVector', () => {
  it('turns string values into numbers and NaN into null', () => {
    expect(
      parseVector([sample({ service: 'order' }, '1.5'), sample({ service: 'auth' }, 'NaN')]),
    ).toEqual([
      { metric: { service: 'order' }, value: 1.5 },
      { metric: { service: 'auth' }, value: null },
    ]);
  });

  it('ignores anything that is not a vector', () => {
    expect(parseVector(undefined)).toEqual([]);
    expect(parseVector([null, 3])).toEqual([]);
  });
});

describe('helpers', () => {
  it('sums samples and indexes them by label', () => {
    const samples = parseVector([
      sample({ service: 'order' }, '2'),
      sample({ service: 'payment' }, '3'),
    ]);
    expect(total(samples)).toBe(5);
    expect(total([])).toBeNull();
    expect(byLabel(samples, 'service')).toEqual({ order: 2, payment: 3 });
  });
});

describe('buildMetricsSummary', () => {
  const now = new Date('2026-12-21T12:00:00.000Z');

  it('combines every query into one summary', () => {
    const results: QueryResults = {
      requestRate: parseVector([
        sample({ service: 'order' }, '12.34567'),
        sample({ service: 'auth' }, '3'),
      ]),
      p95Latency: parseVector([sample({ service: 'order' }, '0.0421')]),
      errorRate: parseVector([
        sample({ service: 'order' }, '0.012345'),
        sample({ service: 'auth' }, 'NaN'),
      ]),
      ordersLastHour: parseVector([sample({}, '41.9')]),
      compensationsLastHour: parseVector([
        sample({ reason: 'restaurant_rejected' }, '2'),
        sample({ reason: 'no_courier_found' }, '1.0000001'),
      ]),
      dlqDepth: parseVector([sample({}, '3')]),
      outboxBacklog: parseVector([
        sample({ service: 'order' }, '5'),
        sample({ service: 'payment' }, '0'),
      ]),
    };

    expect(buildMetricsSummary(results, now)).toEqual({
      services: [
        {
          name: 'auth',
          requestsPerSecond: 3,
          p95LatencyMs: null,
          errorRate: null,
          outboxPending: null,
        },
        {
          name: 'order',
          requestsPerSecond: 12.346,
          p95LatencyMs: 42.1,
          errorRate: 0.0123,
          outboxPending: 5,
        },
        {
          name: 'payment',
          requestsPerSecond: null,
          p95LatencyMs: null,
          errorRate: null,
          outboxPending: 0,
        },
      ],
      ordersLastHour: 42,
      compensationsLastHour: {
        total: 3,
        byReason: { restaurant_rejected: 2, no_courier_found: 1 },
      },
      dlqDepth: 3,
      outboxBacklog: 5,
      generatedAt: '2026-12-21T12:00:00.000Z',
    });
  });

  it('reports zero for empty answers and null for failed queries', () => {
    const results: QueryResults = {
      requestRate: null,
      p95Latency: null,
      errorRate: null,
      ordersLastHour: [],
      compensationsLastHour: [],
      dlqDepth: null,
      outboxBacklog: null,
    };
    expect(buildMetricsSummary(results, now)).toEqual({
      services: null,
      ordersLastHour: 0,
      compensationsLastHour: { total: 0, byReason: {} },
      dlqDepth: null,
      outboxBacklog: null,
      generatedAt: now.toISOString(),
    });
  });
});
