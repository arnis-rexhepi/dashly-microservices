import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EventEnvelope, EventMap, EventType } from '@dashly/contracts';
import { createLogger, type IncomingMessage } from '@dashly/node-kit';
import type { Payment } from '../../src/db/schema.js';

export const silentLogger = createLogger('payment-test', 'silent');

export const CUSTOMER_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
export const OTHER_CUSTOMER_ID = '3f2b8c1a-1111-4a2b-9c3d-4e5f6a7b8c9d';
export const ADMIN_ID = '5a1d2c3b-2222-4c5d-8e9f-0a1b2c3d4e5f';

/** A payment row as the repository would return it. */
export function makePayment(overrides: Partial<Payment> = {}): Payment {
  const orderId = overrides.orderId ?? randomUUID();
  const now = new Date('2026-12-21T12:00:00.000Z');
  return {
    id: randomUUID(),
    orderId,
    customerId: CUSTOMER_ID,
    amount: 940,
    currency: 'EUR',
    provider: 'fake',
    providerPaymentId: `fake_pi_${orderId}`,
    clientSecret: `fake_secret_${orderId}`,
    status: 'requires_payment',
    refundedAmount: 0,
    cancellationReason: null,
    succeededAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/** Reads the example message the contracts package ships for an event. */
export function loadExample<T extends EventType>(type: T): EventEnvelope<T> {
  const url = import.meta.resolve(`@dashly/contracts/examples/${type}.v1.json`);
  return JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as EventEnvelope<T>;
}

/** A fresh copy of the example with a new message id and the given data changes, ready for a handler. */
export function messageFor<T extends EventType>(
  type: T,
  data: Partial<EventMap[T]> = {},
): IncomingMessage {
  const example = loadExample(type);
  return {
    envelope: { ...example, id: randomUUID(), data: { ...example.data, ...data } },
    attempt: 0,
  };
}
