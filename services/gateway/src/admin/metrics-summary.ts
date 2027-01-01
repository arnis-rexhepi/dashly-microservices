import { byLabel, total, type PromSample, type QUERIES } from './prometheus.js';

/** Traffic numbers for one service over the last 5 minutes. */
export interface ServiceTraffic {
  name: string;
  requestsPerSecond: number | null;
  p95LatencyMs: number | null;
  /** Share of requests answered with a 5xx status, from 0 to 1. */
  errorRate: number | null;
  /** Events written to the outbox but not yet published. */
  outboxPending: number | null;
}

/** The admin dashboard's metrics summary. Any number Prometheus could not give is null. */
export interface MetricsSummary {
  services: ServiceTraffic[] | null;
  ordersLastHour: number | null;
  compensationsLastHour: { total: number; byReason: Record<string, number> } | null;
  dlqDepth: number | null;
  outboxBacklog: number | null;
  generatedAt: string;
}

/** The answer to each query, or null when that query failed. */
export type QueryResults = Record<keyof typeof QUERIES, PromSample[] | null>;

const round = (value: number | null, digits: number) =>
  value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits;

/** Builds the summary from the raw query answers. */
export function buildMetricsSummary(results: QueryResults, now: Date): MetricsSummary {
  const traffic = [
    results.requestRate,
    results.p95Latency,
    results.errorRate,
    results.outboxBacklog,
  ];
  const services = traffic.every((r) => r === null) ? null : serviceTraffic(results);

  let compensationsLastHour: MetricsSummary['compensationsLastHour'] = null;
  if (results.compensationsLastHour) {
    const byReason: Record<string, number> = {};
    for (const [reason, value] of Object.entries(
      byLabel(results.compensationsLastHour, 'reason'),
    )) {
      byReason[reason] = Math.round(value ?? 0);
    }
    const sum = Object.values(byReason).reduce((a, b) => a + b, 0);
    compensationsLastHour = { total: sum, byReason };
  }

  const orders = total(results.ordersLastHour);
  // An empty answer means "no orders yet" once Prometheus itself answered.
  const ordersLastHour = results.ordersLastHour ? Math.round(orders ?? 0) : null;

  return {
    services,
    ordersLastHour,
    compensationsLastHour,
    dlqDepth: results.dlqDepth ? (total(results.dlqDepth) ?? 0) : null,
    outboxBacklog: results.outboxBacklog ? (total(results.outboxBacklog) ?? 0) : null,
    generatedAt: now.toISOString(),
  };
}

function serviceTraffic(results: QueryResults): ServiceTraffic[] {
  const rate = byLabel(results.requestRate, 'service');
  const p95 = byLabel(results.p95Latency, 'service');
  const errors = byLabel(results.errorRate, 'service');
  const outbox = byLabel(results.outboxBacklog, 'service');
  const names = new Set([
    ...Object.keys(rate),
    ...Object.keys(p95),
    ...Object.keys(errors),
    ...Object.keys(outbox),
  ]);

  return [...names].sort().map((name) => ({
    name,
    requestsPerSecond: round(rate[name] ?? null, 3),
    p95LatencyMs: round(p95[name] === undefined || p95[name] === null ? null : p95[name] * 1000, 1),
    errorRate: round(errors[name] ?? null, 4),
    outboxPending: outbox[name] ?? null,
  }));
}
