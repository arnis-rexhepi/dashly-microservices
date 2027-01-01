/** Thrown when an HTTP dependency cannot be reached, times out or answers with garbage. */
export class DependencyError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DependencyError';
  }
}

/** A JSON response: its status and the parsed body (undefined when it is not JSON). */
export interface JsonResponse {
  status: number;
  body: unknown;
}

/**
 * GETs a URL and parses the JSON body, giving up after `timeoutMs`. Network
 * errors and timeouts become a DependencyError; HTTP error statuses do not, so
 * callers can read the body of a 503 health check.
 */
export async function getJson(
  url: string,
  options: { timeoutMs: number; headers?: Record<string, string> },
): Promise<JsonResponse> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { accept: 'application/json', ...options.headers },
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (err) {
    throw new DependencyError(`could not reach ${new URL(url).origin}`, { cause: err });
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  return { status: response.status, body };
}
