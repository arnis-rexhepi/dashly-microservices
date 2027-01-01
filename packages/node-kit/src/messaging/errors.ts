/** Thrown by a handler when the message was already processed earlier. */
export class DuplicateMessageError extends Error {
  constructor() {
    super('message already processed');
    this.name = 'DuplicateMessageError';
  }
}

/** Thrown by a handler when retrying cannot help, so the message goes straight to the DLQ. */
export class PermanentError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PermanentError';
  }
}

/** The broker accepted a message but no queue was bound to receive it. */
export class UnroutableError extends Error {
  constructor(routingKey: string) {
    super(`no queue is bound for ${routingKey}`);
    this.name = 'UnroutableError';
  }
}
