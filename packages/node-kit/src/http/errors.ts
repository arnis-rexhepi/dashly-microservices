import type { ErrorResponse } from './openapi.js';

/** The error shape every service returns: `{ "error": { code, message, fields?, requestId? } }`. */
export type ErrorBody = ErrorResponse;

/** An error that is safe to show to the caller, with its HTTP status and a stable code. */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static badRequest(code: string, message: string): AppError {
    return new AppError(400, code, message);
  }
  static unauthorized(message = 'Sign in to continue.'): AppError {
    return new AppError(401, 'unauthorized', message);
  }
  static forbidden(message = 'You do not have access to this.'): AppError {
    return new AppError(403, 'forbidden', message);
  }
  static notFound(what = 'Resource'): AppError {
    return new AppError(404, 'not_found', `${what} was not found.`);
  }
  static conflict(code: string, message: string): AppError {
    return new AppError(409, code, message);
  }
  static unprocessable(code: string, message: string, fields?: Record<string, string>): AppError {
    return new AppError(422, code, message, fields);
  }
  /** 422 with one message per invalid field, the answer to any failed input check. */
  static validation(fields: Record<string, string>): AppError {
    return new AppError(422, 'validation_failed', 'Some fields are invalid.', fields);
  }
  /** 503 for a dependency that is down; the message tells the caller what to do. */
  static unavailable(message: string): AppError {
    return new AppError(503, 'service_unavailable', message);
  }
}
