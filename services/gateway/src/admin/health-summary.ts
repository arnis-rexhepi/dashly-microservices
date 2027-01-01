/** State of one service as shown on the admin screen. */
export type ServiceStatus = 'up' | 'down' | 'degraded';

/** One dependency check reported by a service's `/health/ready`. */
export interface CheckResult {
  status: 'up' | 'down';
  latencyMs?: number;
  error?: string;
}

export interface ServiceHealth {
  name: string;
  status: ServiceStatus;
  latencyMs: number;
  version: string | null;
  checks: Record<string, CheckResult>;
}

export type InfrastructureName = 'postgres' | 'rabbitmq' | 'redis';

export interface InfrastructureHealth {
  status: ServiceStatus | 'unknown';
  /** The services whose checks this status is based on. */
  reportedBy: string[];
}

/**
 * Reads a `/health/ready` answer. A service that answers with its checks but
 * some are down is `degraded` (it runs, a dependency does not); a service that
 * does not answer at all is `down`.
 */
export function readinessToHealth(
  name: string,
  answer: { httpStatus: number; body: unknown } | null,
  latencyMs: number,
): ServiceHealth {
  if (!answer || typeof answer.body !== 'object' || answer.body === null) {
    return { name, status: 'down', latencyMs, version: null, checks: {} };
  }
  const body = answer.body as { status?: unknown; version?: unknown; checks?: unknown };
  const checks = parseChecks(body.checks);
  const ready = answer.httpStatus === 200 && body.status === 'up';
  return {
    name,
    status: ready ? 'up' : 'degraded',
    latencyMs,
    version: typeof body.version === 'string' ? body.version : null,
    checks,
  };
}

function parseChecks(raw: unknown): Record<string, CheckResult> {
  if (typeof raw !== 'object' || raw === null) return {};
  const checks: Record<string, CheckResult> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue;
    const check = value as { status?: unknown; latencyMs?: unknown; error?: unknown };
    checks[name] = {
      status: check.status === 'up' ? 'up' : 'down',
      ...(typeof check.latencyMs === 'number' ? { latencyMs: check.latencyMs } : {}),
      ...(typeof check.error === 'string' ? { error: check.error } : {}),
    };
  }
  return checks;
}

/**
 * Maps a check name to the shared piece of infrastructure it tests. Services
 * name their checks freely (`database`, `postgres`, `db`, `rabbitmq`, `amqp`...),
 * so this goes by keywords.
 */
export function infrastructureOf(checkName: string): InfrastructureName | null {
  const name = checkName.toLowerCase();
  if (/postgres|database|^db$|^pg$/.test(name)) return 'postgres';
  if (/rabbit|amqp|broker|messaging/.test(name)) return 'rabbitmq';
  if (/redis/.test(name)) return 'redis';
  return null;
}

/** Combines what several reporters say about one dependency. */
function combine(reports: { by: string; status: 'up' | 'down' }[]): InfrastructureHealth {
  const reportedBy = reports.map((r) => r.by);
  if (reports.length === 0) return { status: 'unknown', reportedBy };
  const up = reports.filter((r) => r.status === 'up').length;
  if (up === reports.length) return { status: 'up', reportedBy };
  if (up === 0) return { status: 'down', reportedBy };
  return { status: 'degraded', reportedBy };
}

/**
 * Derives the state of Postgres, RabbitMQ and Redis from the services' own
 * checks, plus the gateway's Redis ping. "degraded" means some services reach it
 * and some do not, which usually points at the services rather than the database.
 */
export function deriveInfrastructure(
  services: ServiceHealth[],
  gatewayRedis: 'up' | 'down',
): Record<InfrastructureName, InfrastructureHealth> {
  const reports: Record<InfrastructureName, { by: string; status: 'up' | 'down' }[]> = {
    postgres: [],
    rabbitmq: [],
    redis: [{ by: 'gateway', status: gatewayRedis }],
  };
  for (const service of services) {
    for (const [checkName, check] of Object.entries(service.checks)) {
      const kind = infrastructureOf(checkName);
      if (kind) reports[kind].push({ by: service.name, status: check.status });
    }
  }
  return {
    postgres: combine(reports.postgres),
    rabbitmq: combine(reports.rabbitmq),
    redis: combine(reports.redis),
  };
}
