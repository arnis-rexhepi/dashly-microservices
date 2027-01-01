import { DependencyError, getJson } from '../http-client.js';

/** One series of an instant-vector answer: its labels and its value. */
export interface PromSample {
  metric: Record<string, string>;
  value: number | null;
}

/**
 * Business metric names published by the order service. They live here, in one
 * place, so a rename on the producer side is a one-line change here.
 */
const ORDERS_CREATED_METRIC = 'dashly_orders_created_total';
const SAGA_COMPENSATIONS_METRIC = 'dashly_saga_compensations_total';

const DURATION = 'http_server_request_duration_seconds';

/** The PromQL behind every number of the admin metrics summary. */
export const QUERIES = {
  requestRate: `sum by (service) (rate(${DURATION}_count[5m]))`,
  p95Latency: `histogram_quantile(0.95, sum by (service, le) (rate(${DURATION}_bucket[5m])))`,
  errorRate: `sum by (service) (rate(${DURATION}_count{status=~"5.."}[5m])) / sum by (service) (rate(${DURATION}_count[5m]))`,
  ordersLastHour: `sum(increase(${ORDERS_CREATED_METRIC}[1h]))`,
  compensationsLastHour: `sum by (reason) (increase(${SAGA_COMPENSATIONS_METRIC}[1h]))`,
  dlqDepth: `sum(rabbitmq_queue_messages{queue=~".+\\\\.dlq"})`,
  outboxBacklog: 'sum by (service) (dashly_outbox_pending)',
} as const;

/**
 * Turns Prometheus's `[timestamp, "value"]` pairs into numbers. NaN and
 * infinities (for example an error rate with no traffic, 0/0) become null.
 */
export function parseVector(result: unknown): PromSample[] {
  if (!Array.isArray(result)) return [];
  return result.flatMap((entry): PromSample[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { metric, value } = entry as { metric?: unknown; value?: unknown };
    const raw = Array.isArray(value) ? Number(value[1]) : Number.NaN;
    return [
      {
        metric:
          typeof metric === 'object' && metric !== null ? (metric as Record<string, string>) : {},
        value: Number.isFinite(raw) ? raw : null,
      },
    ];
  });
}

/** Sums every sample, or null when there are none (the metric does not exist yet). */
export function total(samples: PromSample[] | null): number | null {
  if (!samples || samples.length === 0) return null;
  return samples.reduce((sum, s) => sum + (s.value ?? 0), 0);
}

/** Indexes samples by one label, for example `service`. Samples without it are skipped. */
export function byLabel(
  samples: PromSample[] | null,
  label: string,
): Record<string, number | null> {
  const result: Record<string, number | null> = {};
  for (const sample of samples ?? []) {
    const key = sample.metric[label];
    if (key !== undefined) result[key] = sample.value;
  }
  return result;
}

/** Calls the Prometheus HTTP API. */
export class PrometheusClient {
  constructor(private readonly options: { baseUrl: string; timeoutMs?: number }) {}

  /** Runs an instant query and returns its samples. */
  async query(promql: string): Promise<PromSample[]> {
    const url = `${this.options.baseUrl.replace(/\/+$/, '')}/api/v1/query?query=${encodeURIComponent(promql)}`;
    const { status, body } = await getJson(url, { timeoutMs: this.options.timeoutMs ?? 3_000 });
    const answer = body as
      { status?: unknown; data?: { resultType?: unknown; result?: unknown } } | undefined;
    if (status !== 200 || answer?.status !== 'success' || answer.data?.resultType !== 'vector') {
      throw new DependencyError(`prometheus answered ${status}`);
    }
    return parseVector(answer.data.result);
  }
}
