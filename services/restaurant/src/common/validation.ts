import { ValidationPipe, type ValidationError } from '@nestjs/common';
import { AppError } from '@dashly/node-kit';

/**
 * Flattens class-validator's nested errors into `{ "items.0.quantity": "must not be
 * less than 1" }`, the `fields` map of the shared error shape.
 */
export function toFieldErrors(
  errors: readonly ValidationError[],
  parent = '',
): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const error of errors) {
    const path = parent ? `${parent}.${error.property}` : error.property;
    const constraints = error.constraints ?? {};
    const first = constraints.whitelistValidation
      ? 'is not allowed'
      : Object.values(constraints)[0];
    if (first) {
      // class-validator starts messages with the property name; the path already says it.
      fields[path] = first.startsWith(`${error.property} `)
        ? first.slice(error.property.length + 1)
        : first;
    }
    Object.assign(fields, toFieldErrors(error.children ?? [], path));
  }
  return fields;
}

/**
 * The global validation pipe: unknown fields are rejected, strings from the query
 * are converted to the DTO's types, and failures become `422 validation_failed`.
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    stopAtFirstError: true,
    exceptionFactory: (errors) => AppError.validation(toFieldErrors(errors)),
  });
}
