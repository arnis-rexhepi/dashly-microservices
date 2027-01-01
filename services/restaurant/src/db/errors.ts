/** The parts of a Postgres error this service reacts to. */
export interface PgErrorInfo {
  code?: string;
  constraint?: string;
}

/** Finds the Postgres error behind a Drizzle error (Drizzle wraps it in `cause`). */
export function pgErrorOf(err: unknown): PgErrorInfo {
  let current: unknown = err;
  for (let depth = 0; depth < 3 && current && typeof current === 'object'; depth++) {
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof candidate.code === 'string') {
      return {
        code: candidate.code,
        ...(typeof candidate.constraint === 'string' ? { constraint: candidate.constraint } : {}),
      };
    }
    current = candidate.cause;
  }
  return {};
}

/** True when the error is a unique-constraint violation, optionally on a given constraint. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const info = pgErrorOf(err);
  return info.code === '23505' && (constraint === undefined || info.constraint === constraint);
}
