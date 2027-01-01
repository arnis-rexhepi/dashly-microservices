import { count, desc, eq, sql } from 'drizzle-orm';
import type { Db, Executor, Tx } from '../db/client.js';
import { payments, refunds, type NewPayment, type Payment, type Refund } from '../db/schema.js';
import type { PaymentStatus } from '../domain/payment-rules.js';

/** Which page of payments to read, optionally only those in one status. */
export interface PageQuery {
  page: number;
  pageSize: number;
  status?: PaymentStatus | undefined;
}

/** Database access for payments and refunds. Holds no business rules. */
export class PaymentRepository {
  constructor(private readonly db: Db) {}

  async findByOrderId(orderId: string, ex: Executor = this.db): Promise<Payment | undefined> {
    const [row] = await ex.select().from(payments).where(eq(payments.orderId, orderId));
    return row;
  }

  /**
   * Reads a payment and locks its row until the transaction ends, so two changes to
   * the same payment (a confirm and a cancel, say) run one after the other.
   */
  async lockByOrderId(tx: Tx, orderId: string): Promise<Payment | undefined> {
    const [row] = await tx
      .select()
      .from(payments)
      .where(eq(payments.orderId, orderId))
      .for('update');
    return row;
  }

  async findByProviderPaymentId(providerPaymentId: string): Promise<Payment | undefined> {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.providerPaymentId, providerPaymentId));
    return row;
  }

  /** Inserts a payment unless the order already has one. Returns the new row, or undefined. */
  async insert(tx: Tx, payment: NewPayment): Promise<Payment | undefined> {
    const [row] = await tx
      .insert(payments)
      .values(payment)
      .onConflictDoNothing({ target: payments.orderId })
      .returning();
    return row;
  }

  async update(
    tx: Tx,
    id: string,
    changes: Partial<
      Pick<Payment, 'status' | 'refundedAmount' | 'cancellationReason' | 'succeededAt'>
    >,
  ): Promise<Payment> {
    const [row] = await tx
      .update(payments)
      .set({ ...changes, updatedAt: sql`now()` })
      .where(eq(payments.id, id))
      .returning();
    if (!row) throw new Error(`payment ${id} disappeared during an update`);
    return row;
  }

  async insertRefund(tx: Tx, refund: typeof refunds.$inferInsert): Promise<Refund> {
    const [row] = await tx.insert(refunds).values(refund).returning();
    if (!row) throw new Error('refund insert returned nothing');
    return row;
  }

  async lockRefundByProviderId(tx: Tx, providerRefundId: string): Promise<Refund | undefined> {
    const [row] = await tx
      .select()
      .from(refunds)
      .where(eq(refunds.providerRefundId, providerRefundId))
      .for('update');
    return row;
  }

  async updateRefund(tx: Tx, id: string, status: Refund['status']): Promise<void> {
    await tx
      .update(refunds)
      .set({ status, updatedAt: sql`now()` })
      .where(eq(refunds.id, id));
  }

  async lockById(tx: Tx, id: string): Promise<Payment | undefined> {
    const [row] = await tx.select().from(payments).where(eq(payments.id, id)).for('update');
    return row;
  }

  /** One page of payments, newest first, with the total count for the pager. */
  async list(query: PageQuery): Promise<{ items: Payment[]; total: number }> {
    const where = query.status ? eq(payments.status, query.status) : undefined;
    const [items, totals] = await Promise.all([
      this.db
        .select()
        .from(payments)
        .where(where)
        .orderBy(desc(payments.createdAt), desc(payments.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ value: count() }).from(payments).where(where),
    ]);
    return { items, total: totals[0]?.value ?? 0 };
  }
}
