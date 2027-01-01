import { randomUUID } from 'node:crypto';
import type { OutboxWriter } from '@dashly/node-kit';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db, Tx } from '../../src/db/client.js';
import type { NewPayment, Payment, Refund, refunds } from '../../src/db/schema.js';
import type { PaymentRepository } from '../../src/payments/repository.js';
import { PaymentService } from '../../src/payments/service.js';
import { FakeProvider, type FakeOutcome } from '../../src/providers/fake.js';
import type {
  CreateIntentInput,
  IntentStatus,
  ProviderIntent,
  ProviderRefund,
  RefundInput,
} from '../../src/providers/types.js';
import { CUSTOMER_ID, makePayment, messageFor, silentLogger } from '../support/fixtures.js';

type NewRefund = typeof refunds.$inferInsert;

/**
 * A database that only knows whether a transaction is open. The inbox insert of
 * `handleOnce` always succeeds, so every message counts as new.
 */
class FakeDb {
  open = false;

  async transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    const returning = () => Promise.resolve([{}]);
    const tx = {
      insert: () => ({ values: () => ({ onConflictDoNothing: () => ({ returning }) }) }),
    } as unknown as Tx;
    this.open = true;
    try {
      return await work(tx);
    } finally {
      this.open = false;
    }
  }
}

/** In-memory payments and refunds, with the same methods the service uses. */
class FakeRepository {
  readonly payments = new Map<string, Payment>();
  readonly refunds: NewRefund[] = [];

  constructor(private readonly db: FakeDb) {}

  findByOrderId(orderId: string): Promise<Payment | undefined> {
    return Promise.resolve(this.copy(this.payments.get(orderId)));
  }

  findByProviderPaymentId(intentId: string): Promise<Payment | undefined> {
    const found = [...this.payments.values()].find((p) => p.providerPaymentId === intentId);
    return Promise.resolve(this.copy(found));
  }

  lockByOrderId(_tx: Tx, orderId: string): Promise<Payment | undefined> {
    if (!this.db.open) throw new Error('a row can only be locked inside a transaction');
    return this.findByOrderId(orderId);
  }

  insert(_tx: Tx, row: NewPayment): Promise<Payment | undefined> {
    if (this.payments.has(row.orderId)) return Promise.resolve(undefined);
    const payment = makePayment({ ...row, status: 'requires_payment' });
    this.payments.set(payment.orderId, payment);
    return Promise.resolve(this.copy(payment));
  }

  update(_tx: Tx, id: string, changes: Partial<Payment>): Promise<Payment> {
    const current = [...this.payments.values()].find((p) => p.id === id);
    if (!current) throw new Error(`no payment ${id}`);
    const updated = { ...current, ...changes };
    this.payments.set(updated.orderId, updated);
    return Promise.resolve({ ...updated });
  }

  insertRefund(_tx: Tx, refund: NewRefund): Promise<Refund> {
    this.refunds.push(refund);
    return Promise.resolve(refund as Refund);
  }

  private copy(payment: Payment | undefined): Payment | undefined {
    return payment ? { ...payment } : undefined;
  }
}

/** The fake provider, noting for every call whether a transaction was open at that moment. */
class RecordingProvider extends FakeProvider {
  readonly calls: { call: string; inTransaction: boolean }[] = [];
  /** Runs once, just before the next cancel reaches the provider. */
  beforeCancel?: () => Promise<void>;

  constructor(private readonly db: FakeDb) {
    super();
  }

  override createIntent(input: CreateIntentInput): Promise<ProviderIntent> {
    this.record('createIntent');
    return super.createIntent(input);
  }

  override retrieve(intentId: string): Promise<ProviderIntent> {
    this.record('retrieve');
    return super.retrieve(intentId);
  }

  override pay(intentId: string, outcome: FakeOutcome): Promise<void> {
    this.record('pay');
    return super.pay(intentId, outcome);
  }

  override async cancel(intentId: string): Promise<IntentStatus> {
    this.record('cancel');
    const hook = this.beforeCancel;
    this.beforeCancel = undefined;
    await hook?.();
    return super.cancel(intentId);
  }

  override refund(input: RefundInput): Promise<ProviderRefund> {
    this.record('refund');
    return super.refund(input);
  }

  private record(call: string): void {
    this.calls.push({ call, inTransaction: this.db.open });
  }
}

let db: FakeDb;
let repo: FakeRepository;
let provider: RecordingProvider;
let events: string[];
let service: PaymentService;

beforeEach(() => {
  db = new FakeDb();
  repo = new FakeRepository(db);
  provider = new RecordingProvider(db);
  events = [];
  const outbox = {
    enqueue: (_tx: unknown, type: string) => {
      events.push(type);
      return Promise.resolve();
    },
  } as unknown as OutboxWriter;
  service = new PaymentService({
    db: db as unknown as Db,
    repo: repo as unknown as PaymentRepository,
    provider,
    outbox,
    logger: silentLogger,
  });
});

/** Puts an unpaid payment for a new order in the fake database. */
function unpaidOrder(): string {
  const payment = makePayment({ orderId: randomUUID() });
  repo.payments.set(payment.orderId, payment);
  return payment.orderId;
}

const customer = {
  id: CUSTOMER_ID,
  email: 'arta@dashly.test',
  name: 'Arta',
  role: 'customer' as const,
  expiresAt: new Date(Date.now() + 60 * 60_000),
};

describe('PaymentService and the payment provider', () => {
  it('creates the intent for order.created before the transaction opens', async () => {
    const orderId = randomUUID();
    await service.onOrderCreated(messageFor('order.created', { orderId, customerId: CUSTOMER_ID }));

    expect(provider.calls[0]).toEqual({ call: 'createIntent', inTransaction: false });
    expect(provider.calls.every((c) => !c.inTransaction)).toBe(true);
    expect(repo.payments.get(orderId)).toMatchObject({ status: 'requires_payment' });
  });

  it('does not ask the provider again when the order already has a payment', async () => {
    const orderId = unpaidOrder();
    await service.onOrderCreated(messageFor('order.created', { orderId, customerId: CUSTOMER_ID }));
    expect(provider.calls).toEqual([]);
  });

  it('takes a payment on confirm and saves it afterwards', async () => {
    const orderId = unpaidOrder();
    const view = await service.confirm(orderId, customer, 'success');

    expect(view.status).toBe('succeeded');
    expect(events).toEqual(['payment.succeeded']);
    expect(provider.calls.map((c) => c.call)).toEqual(['pay', 'retrieve']);
    expect(provider.calls.every((c) => !c.inTransaction)).toBe(true);
  });

  it('cancels an unpaid payment at the provider before saving the cancellation', async () => {
    const orderId = unpaidOrder();
    await service.onOrderCancelled(
      messageFor('order.cancelled', { orderId, reason: 'payment_timeout', refundRequired: false }),
    );

    expect(provider.calls).toEqual([{ call: 'cancel', inTransaction: false }]);
    expect(repo.payments.get(orderId)).toMatchObject({
      status: 'canceled',
      cancellationReason: 'payment_timeout',
    });
    expect(events).toEqual([]);
  });

  it('refunds a paid payment at the provider before saving the refund', async () => {
    const orderId = unpaidOrder();
    await service.confirm(orderId, customer, 'success');
    provider.calls.length = 0;
    events.length = 0;

    await service.onRefundRequested(
      messageFor('payment.refund_requested', { orderId, reason: 'restaurant_rejected' }),
    );

    expect(provider.calls).toEqual([{ call: 'refund', inTransaction: false }]);
    expect(repo.payments.get(orderId)).toMatchObject({ status: 'refunded', refundedAmount: 940 });
    expect(repo.refunds).toHaveLength(1);
    expect(events).toEqual(['payment.refunded']);
  });

  it('works the change out again when the payment changed while the provider answered', async () => {
    const orderId = unpaidOrder();
    // The customer pays, and the payment is recorded, while the cancel is on its way.
    provider.beforeCancel = async () => {
      await service.confirm(orderId, customer, 'success');
    };

    await service.onRefundRequested(
      messageFor('payment.refund_requested', { orderId, reason: 'customer_cancelled' }),
    );

    // The first plan (cancel, then refund the surprise payment) was made for an unpaid
    // payment. It is dropped and the paid payment is refunded instead, once.
    expect(repo.payments.get(orderId)).toMatchObject({ status: 'refunded', refundedAmount: 940 });
    expect(repo.refunds).toHaveLength(1);
    expect(events).toEqual(['payment.succeeded', 'payment.refunded']);
    expect(provider.calls.every((c) => !c.inTransaction)).toBe(true);
  });
});
