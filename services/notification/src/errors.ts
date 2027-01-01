/**
 * Thrown when a message refers to something an earlier message has not delivered
 * yet, for example an order email before the customer's account arrived. It is an
 * ordinary error, so the queue retries the message with backoff.
 */
export class NotYetKnownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotYetKnownError';
  }
}
