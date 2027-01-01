import { AppError } from '@dashly/node-kit';

/**
 * Turns a PATCH body into the changes to save: fields that were left out are
 * skipped, and `null` is only accepted for the fields listed as `nullable`.
 * Validation treats every PATCH field as optional, which in
 * class-validator also lets `null` through, so this closes that gap.
 */
export function toChanges<T extends object>(
  body: T,
  nullable: readonly (keyof T)[] = [],
): Partial<T> {
  const changes: Partial<T> = {};
  const problems: Record<string, string> = {};
  for (const [key, value] of Object.entries(body) as [keyof T, T[keyof T]][]) {
    if (value === undefined) continue;
    if (value === null && !nullable.includes(key)) {
      problems[String(key)] = 'must not be empty';
      continue;
    }
    changes[key] = value;
  }
  if (Object.keys(problems).length > 0) {
    throw AppError.validation(problems);
  }
  return changes;
}
