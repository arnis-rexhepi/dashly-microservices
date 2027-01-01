import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { isApiError } from '@/lib/api/errors';

/**
 * Copies the API's per-field validation errors onto the form, so the message
 * appears next to the right input. `aliases` maps API field paths to form
 * field names when they differ (for example "deliveryAddress.line" → "line").
 * Returns true when at least one field error was shown.
 */
export function applyFieldErrors<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  aliases: Record<string, Path<T>> = {},
  known?: readonly string[],
): boolean {
  if (!isApiError(error)) return false;
  let applied = false;
  for (const [apiField, message] of Object.entries(error.fields)) {
    const field = aliases[apiField] ?? (apiField as Path<T>);
    if (known && !known.includes(field)) continue;
    setError(field, { type: 'server', message }, { shouldFocus: !applied });
    applied = true;
  }
  return applied;
}
