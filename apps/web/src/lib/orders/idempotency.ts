/**
 * The Idempotency-Key for placing an order. Retrying the same attempt (same
 * bag, address and promo) reuses the key, so a timeout followed by a retry
 * cannot create two orders. Changing anything starts a new attempt.
 */
export interface OrderAttempt {
  payload: string;
  key: string;
}

export function attemptFor(
  previous: OrderAttempt | null,
  payload: unknown,
  newKey: () => string = () => crypto.randomUUID(),
): OrderAttempt {
  const serialised = JSON.stringify(payload);
  if (previous && previous.payload === serialised) return previous;
  return { payload: serialised, key: newKey() };
}
