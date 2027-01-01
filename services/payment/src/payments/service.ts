import type {
  CancellationReason,
  OrderCancelledV1,
  OrderCreatedV1,
  PaymentRefundRequestedV1,
} from '@dashly/contracts';
import {
  AppError,
  handleOnce,
  type AuthUser,
  type IncomingMessage,
  type Logger,
  type OutboxWriter,
  type Page,
} from '@dashly/node-kit';
import type { Db, Tx } from '../db/client.js';
import type { Payment } from '../db/schema.js';
import {
  assertTransition,
  decideOnOrderCancelled,
  decideOnProviderSuccess,
  decideOnRefundRequested,
  lateRefundReason,
  refundableAmount,
  statusAfterRefund,
  type PaymentStatus,
  type RefundStatus,
} from '../domain/payment-rules.js';
import { paymentAmountTotal, paymentsTotal, refundsTotal } from '../metrics.js';
import {
  CardDeclinedError,
  FakeProvider,
  IntentCanceledError,
  type FakeOutcome,
} from '../providers/fake.js';
import type { WebhookEvent } from '../providers/stripe-webhooks.js';
import type { IntentStatus, PaymentProvider } from '../providers/types.js';
import { canPayPayment, canViewPayment } from './access.js';
import {
  PaymentChangedError,
  PaymentNotFoundYetError,
  ProviderMismatchError,
  RefundRejectedError,
  WebhookTooEarlyError,
} from './errors.js';
import { paymentRefundedData, paymentSucceededData } from './events.js';
import type { PageQuery, PaymentRepository } from './repository.js';
import {
  toAdminPaymentView,
  toPaymentView,
  type AdminPaymentView,
  type PaymentView,
} from './views.js';

/** Name under which this service records handled messages in its inbox table. */
const CONSUMER = 'payment';

/** How often a change is tried again when the payment changed while the provider answered. */
const MAX_CHANGE_ATTEMPTS = 3;

export interface PaymentServiceDeps {
  db: Db;
  repo: PaymentRepository;
  provider: PaymentProvider;
  outbox: OutboxWriter;
  logger: Logger;
  /** Stripe publishable key handed to the browser; only used with the Stripe provider. */
  publishableKey?: string | undefined;
}

/** Registers work to run only after the surrounding transaction committed, such as counting a metric. */
type OnCommit = (effect: () => void) => void;

/** Runs the saving step of a change in a transaction: once per message for consumers. */
type RunInTransaction = <T>(work: (tx: Tx, onCommit: OnCommit) => Promise<T>) => Promise<T>;

/** What the provider said about a refund, gathered before the transaction opens. */
interface RefundOutcome {
  amount: number;
  /** Missing when nothing was left to give back, so the provider was not asked. */
  result?: { id: string; status: Exclude<RefundStatus, 'failed'> };
}

/**
 * The provider calls a change needed and what they returned. It is worked out from
 * the payment's status, and only saved while the payment still has that status.
 */
type ProviderWork =
  | { kind: 'none' }
  | { kind: 'mark_succeeded' }
  | { kind: 'cancel'; reason: CancellationReason; refund?: RefundOutcome }
  | { kind: 'refund'; reason: CancellationReason; refund: RefundOutcome };

/**
 * The payment use cases: create a payment when an order is placed, take the money,
 * cancel unpaid payments and refund paid ones.
 *
 * Provider calls (Stripe) are slow, so they never run inside a database
 * transaction: a row lock held while waiting on the network would block every
 * other change to that payment and keep a connection busy. Each change first
 * reads the payment and calls the provider, then saves the result in a short
 * transaction that locks the row and checks the status is still the same. Every
 * event goes out through the outbox in that same transaction.
 */
export class PaymentService {
  private readonly db: Db;
  private readonly repo: PaymentRepository;
  private readonly provider: PaymentProvider;
  private readonly outbox: OutboxWriter;
  private readonly log: Logger;
  private readonly publishableKey: string | undefined;

  constructor(deps: PaymentServiceDeps) {
    this.db = deps.db;
    this.repo = deps.repo;
    this.provider = deps.provider;
    this.outbox = deps.outbox;
    this.log = deps.logger;
    this.publishableKey = deps.publishableKey;
  }

  /** The payment of an order, for its customer or an admin. */
  async getForOrder(orderId: string, user: AuthUser): Promise<PaymentView> {
    const payment = await this.repo.findByOrderId(orderId);
    if (!payment) throw AppError.notFound('Payment');
    if (!canViewPayment(user, payment)) throw AppError.forbidden();
    return toPaymentView(payment, this.publishableKey);
  }

  /**
   * Records that the customer paid. With the fake provider the request says how the
   * test payment ends; with Stripe the intent is read back from Stripe and only its
   * answer counts. Calling this again after success just returns the payment.
   */
  async confirm(
    orderId: string,
    user: AuthUser,
    outcome: FakeOutcome | undefined,
    requestId?: string,
  ): Promise<PaymentView> {
    const payment = await this.repo.findByOrderId(orderId);
    if (!payment) throw AppError.notFound('Payment');
    if (!canPayPayment(user, payment)) throw AppError.forbidden();

    if (decideOnProviderSuccess(payment.status) === 'already_recorded') {
      return toPaymentView(payment, this.publishableKey);
    }
    if (payment.status === 'canceled') throw paymentCanceled();

    const status = await this.checkWithProvider(payment, outcome);
    if (status === 'canceled') throw paymentCanceled();
    if (status !== 'succeeded') {
      throw AppError.conflict(
        'payment_not_completed',
        'The payment is not completed yet. Try again in a moment.',
      );
    }

    const updated = await this.changePayment({
      orderId,
      inTransaction: (work) => this.inTransaction(work),
      prepare: (current) => this.prepareProviderSuccess(current),
      missing: () => AppError.notFound('Payment'),
      requestId,
    });
    return toPaymentView(updated, this.publishableKey);
  }

  /** One page of all payments, for the admin screen. */
  async list(query: PageQuery): Promise<Page<AdminPaymentView>> {
    const { items, total } = await this.repo.list(query);
    return {
      items: items.map(toAdminPaymentView),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** `order.created`: create the payment and the provider's intent. Idempotent on the order id. */
  async onOrderCreated(message: IncomingMessage): Promise<void> {
    const order = message.envelope.data as OrderCreatedV1;
    // The intent is created before the transaction opens. The provider returns the
    // same intent for the same order, so a retry or a repeated message is safe.
    const existing = await this.repo.findByOrderId(order.orderId);
    const intent = existing
      ? undefined
      : await this.provider.createIntent({
          orderId: order.orderId,
          customerId: order.customerId,
          amount: order.total,
          currency: order.currency,
        });

    await this.once(message, async (tx, onCommit) => {
      // The order already has a payment: the message only needs to be marked as handled.
      if (!intent) return;
      // Inserts nothing when a parallel delivery of the same order got there first.
      const created = await this.repo.insert(tx, {
        orderId: order.orderId,
        customerId: order.customerId,
        amount: order.total,
        currency: order.currency,
        provider: this.provider.name,
        providerPaymentId: intent.id,
        clientSecret: intent.clientSecret,
      });
      if (created) {
        this.log.info(
          { orderId: order.orderId, paymentId: created.id, amount: created.amount },
          'payment created',
        );
        onCommit(() =>
          paymentsTotal.inc({ provider: created.provider, status: 'requires_payment' }),
        );
      }
    });
  }

  /** `order.cancelled`: an unpaid payment is cancelled so a late payment cannot go through. */
  async onOrderCancelled(message: IncomingMessage): Promise<void> {
    const order = message.envelope.data as OrderCancelledV1;
    await this.changePayment({
      orderId: order.orderId,
      inTransaction: (work) => this.once(message, work),
      prepare: (payment) =>
        decideOnOrderCancelled(payment.status) === 'cancel_intent'
          ? this.cancelAtProvider(payment, order.reason)
          : Promise.resolve({ kind: 'none' }),
      missing: () => new PaymentNotFoundYetError(order.orderId),
      requestId: message.requestId,
    });
  }

  /** `payment.refund_requested`: the saga's compensation. Gives back a paid payment in full. */
  async onRefundRequested(message: IncomingMessage): Promise<void> {
    const command = message.envelope.data as PaymentRefundRequestedV1;
    await this.changePayment({
      orderId: command.orderId,
      inTransaction: (work) => this.once(message, work),
      prepare: async (payment): Promise<ProviderWork> => {
        switch (decideOnRefundRequested(payment.status)) {
          case 'refund':
            return {
              kind: 'refund',
              reason: command.reason,
              refund: await this.refundAtProvider(payment),
            };
          case 'cancel_intent':
            return this.cancelAtProvider(payment, command.reason);
          case 'nothing':
            this.log.info(
              { orderId: command.orderId, status: payment.status },
              'refund not needed',
            );
            return { kind: 'none' };
        }
      },
      missing: () => new PaymentNotFoundYetError(command.orderId),
      requestId: message.requestId,
    });
  }

  /** Applies a verified Stripe webhook. Safe to receive the same webhook more than once. */
  async onWebhook(event: WebhookEvent): Promise<void> {
    switch (event.kind) {
      case 'intent_succeeded': {
        const payment = await this.repo.findByProviderPaymentId(event.intentId);
        if (!payment) {
          // The intent is only shown to a customer after its payment row is saved,
          // so an unknown intent was not created by Dashly.
          this.log.warn(
            { intentId: event.intentId },
            'webhook for an unknown payment intent ignored',
          );
          return;
        }
        await this.changePayment({
          orderId: payment.orderId,
          inTransaction: (work) => this.inTransaction(work),
          prepare: (current) => this.prepareProviderSuccess(current),
          missing: () => new Error(`payment of intent ${event.intentId} disappeared`),
          requestId: undefined,
        });
        return;
      }
      case 'refund_updated':
        await this.inTransaction((tx, onCommit) => this.applyRefundUpdate(tx, event, onCommit));
        return;
      case 'ignored':
        return;
    }
  }

  /**
   * Changes one payment in two steps, so no row lock is held while the provider
   * answers: `prepare` reads the payment's status and makes the provider calls it
   * needs, then a short transaction locks the row and saves the result. When the
   * status changed in between (a webhook and a cancel at the same moment, say),
   * the provider's answers may not fit any more, so both steps run again. That is
   * safe because every provider call is idempotent.
   */
  private async changePayment(change: {
    orderId: string;
    inTransaction: RunInTransaction;
    prepare: (payment: Payment) => Promise<ProviderWork>;
    /** The error for an order without a payment. */
    missing: () => Error;
    requestId: string | undefined;
  }): Promise<Payment> {
    for (let attempt = 1; ; attempt++) {
      const payment = await this.repo.findByOrderId(change.orderId);
      if (!payment) throw change.missing();
      const work = await change.prepare(payment);
      try {
        return await change.inTransaction(async (tx, onCommit) => {
          const locked = await this.repo.lockByOrderId(tx, change.orderId);
          if (!locked) throw change.missing();
          // Throwing rolls the transaction back, inbox entry included, so the
          // message is not marked as handled.
          if (locked.status !== payment.status) throw new PaymentChangedError(change.orderId);
          return this.save(tx, locked, work, onCommit, change.requestId);
        });
      } catch (error) {
        if (!(error instanceof PaymentChangedError) || attempt >= MAX_CHANGE_ATTEMPTS) throw error;
        this.log.info(
          { orderId: change.orderId, attempt },
          'payment changed meanwhile, trying again',
        );
      }
    }
  }

  /** What to do once the provider says the customer's money was taken. */
  private async prepareProviderSuccess(payment: Payment): Promise<ProviderWork> {
    switch (decideOnProviderSuccess(payment.status)) {
      case 'already_recorded':
        return { kind: 'none' };
      case 'mark_succeeded':
        return { kind: 'mark_succeeded' };
      case 'refund_late_payment':
        // The order was cancelled before the money arrived: never keep it.
        this.log.warn(
          { orderId: payment.orderId },
          'payment arrived after the order was cancelled, refunding it',
        );
        return {
          kind: 'refund',
          reason: lateRefundReason(payment.cancellationReason),
          refund: await this.refundAtProvider(payment),
        };
    }
  }

  /** Cancels an unpaid intent at the provider. If the customer paid in the meantime, refunds the money too. */
  private async cancelAtProvider(
    payment: Payment,
    reason: CancellationReason,
  ): Promise<ProviderWork> {
    const final: IntentStatus = await this.providerFor(payment).cancel(payment.providerPaymentId);
    if (final !== 'succeeded') return { kind: 'cancel', reason };
    return { kind: 'cancel', reason, refund: await this.refundAtProvider(payment) };
  }

  /** Asks the provider to give back everything not yet returned. */
  private async refundAtProvider(payment: Payment): Promise<RefundOutcome> {
    const amount = refundableAmount(payment);
    if (amount === 0) return { amount };
    const result = await this.providerFor(payment).refund({
      intentId: payment.providerPaymentId,
      orderId: payment.orderId,
      amount,
    });
    if (result.status === 'failed') throw new RefundRejectedError(payment.orderId);
    return { amount, result: { id: result.id, status: result.status } };
  }

  /** Saves what the provider did to a locked payment that still has the status it was prepared for. */
  private async save(
    tx: Tx,
    payment: Payment,
    work: ProviderWork,
    onCommit: OnCommit,
    requestId: string | undefined,
  ): Promise<Payment> {
    switch (work.kind) {
      case 'none':
        return payment;
      case 'mark_succeeded': {
        const updated = await this.changeStatus(tx, payment, 'succeeded', {
          succeededAt: new Date(),
        });
        await this.outbox.enqueue(tx, 'payment.succeeded', paymentSucceededData(updated), {
          correlationId: updated.orderId,
          requestId,
        });
        this.log.info({ orderId: updated.orderId, paymentId: updated.id }, 'payment succeeded');
        onCommit(() => {
          paymentsTotal.inc({ provider: updated.provider, status: 'succeeded' });
          paymentAmountTotal.inc({ currency: updated.currency }, updated.amount);
        });
        return updated;
      }
      case 'cancel': {
        const canceled = await this.changeStatus(tx, payment, 'canceled', {
          cancellationReason: work.reason,
        });
        onCommit(() => paymentsTotal.inc({ provider: canceled.provider, status: 'canceled' }));
        if (!work.refund) {
          this.log.info(
            { orderId: payment.orderId, reason: work.reason },
            'unpaid payment cancelled',
          );
          return canceled;
        }
        this.log.warn(
          { orderId: payment.orderId },
          'customer paid while the order was being cancelled, refunding',
        );
        return this.recordRefund(tx, canceled, work.reason, work.refund, onCommit, requestId);
      }
      case 'refund':
        return this.recordRefund(tx, payment, work.reason, work.refund, onCommit, requestId);
    }
  }

  /** Saves a refund and emits `payment.refunded` once the money is back. */
  private async recordRefund(
    tx: Tx,
    payment: Payment,
    reason: CancellationReason,
    refund: RefundOutcome,
    onCommit: OnCommit,
    requestId: string | undefined,
  ): Promise<Payment> {
    if (!refund.result) {
      const updated = await this.changeStatus(tx, payment, 'refunded');
      await this.emitRefunded(tx, updated, 0, reason, onCommit, requestId);
      return updated;
    }

    const succeeded = refund.result.status === 'succeeded';
    await this.repo.insertRefund(tx, {
      paymentId: payment.id,
      amount: refund.amount,
      reason,
      providerRefundId: refund.result.id,
      status: refund.result.status,
    });
    const updated = await this.changeStatus(tx, payment, statusAfterRefund(refund.result.status), {
      refundedAmount: succeeded ? payment.refundedAmount + refund.amount : payment.refundedAmount,
    });
    if (succeeded) {
      await this.emitRefunded(tx, updated, refund.amount, reason, onCommit, requestId);
    } else {
      this.log.info(
        { orderId: payment.orderId },
        'refund accepted, waiting for the provider to complete it',
      );
    }
    return updated;
  }

  private async applyRefundUpdate(
    tx: Tx,
    event: Extract<WebhookEvent, { kind: 'refund_updated' }>,
    onCommit: OnCommit,
  ): Promise<void> {
    const refund = await this.repo.lockRefundByProviderId(tx, event.refundId);
    if (!refund) {
      // Dashly's refunds carry the order id. If ours is not saved yet, Stripe should
      // send the webhook again later; refunds made elsewhere are ignored.
      if (event.orderId) throw new WebhookTooEarlyError(`refund ${event.refundId}`);
      return;
    }
    // Only a pending refund can still change; final states stay final.
    if (refund.status !== 'pending' || event.status === 'pending') return;

    await this.repo.updateRefund(tx, refund.id, event.status);
    const payment = await this.repo.lockById(tx, refund.paymentId);
    if (!payment) throw new Error(`payment ${refund.paymentId} of refund ${refund.id} is missing`);

    if (event.status === 'failed') {
      this.log.error(
        { orderId: payment.orderId, refundId: event.refundId },
        'refund failed at the provider, needs manual follow-up',
      );
      return;
    }
    if (payment.status !== 'refund_pending') return;
    const updated = await this.changeStatus(tx, payment, 'refunded', {
      refundedAmount: payment.refundedAmount + refund.amount,
    });
    await this.emitRefunded(tx, updated, refund.amount, refund.reason, onCommit, undefined);
  }

  private async emitRefunded(
    tx: Tx,
    payment: Payment,
    amount: number,
    reason: CancellationReason,
    onCommit: OnCommit,
    requestId: string | undefined,
  ): Promise<void> {
    await this.outbox.enqueue(
      tx,
      'payment.refunded',
      paymentRefundedData(payment, amount, reason),
      { correlationId: payment.orderId, requestId },
    );
    this.log.info({ orderId: payment.orderId, amount, reason }, 'payment refunded');
    onCommit(() => {
      paymentsTotal.inc({ provider: payment.provider, status: 'refunded' });
      refundsTotal.inc({ reason });
    });
  }

  /** Saves a status change after checking the rules allow it. */
  private changeStatus(
    tx: Tx,
    payment: Payment,
    to: PaymentStatus,
    extra: Partial<Pick<Payment, 'refundedAmount' | 'cancellationReason' | 'succeededAt'>> = {},
  ): Promise<Payment> {
    assertTransition(payment.status, to);
    return this.repo.update(tx, payment.id, { status: to, ...extra });
  }

  /** Asks the provider whether the intent was paid. With the fake provider this is where the test card "pays". */
  private async checkWithProvider(
    payment: Payment,
    outcome: FakeOutcome | undefined,
  ): Promise<IntentStatus> {
    let provider: PaymentProvider;
    try {
      provider = this.providerFor(payment);
    } catch {
      throw AppError.conflict(
        'provider_unavailable',
        'This payment cannot be completed right now.',
      );
    }
    if (provider instanceof FakeProvider) {
      if (!outcome) {
        throw AppError.validation({ outcome: 'is required by the test payment provider' });
      }
      try {
        await provider.pay(payment.providerPaymentId, outcome);
      } catch (error) {
        if (error instanceof CardDeclinedError) {
          paymentsTotal.inc({ provider: provider.name, status: 'declined' });
          throw new AppError(402, 'card_declined', 'The card was declined. Try another card.');
        }
        if (error instanceof IntentCanceledError) return 'canceled';
        throw error;
      }
    }
    return (await provider.retrieve(payment.providerPaymentId)).status;
  }

  /** The provider that owns this payment; refuses to mix providers. */
  private providerFor(payment: Payment): PaymentProvider {
    if (payment.provider !== this.provider.name)
      throw new ProviderMismatchError(payment.provider, this.provider.name);
    return this.provider;
  }

  /** Runs a consumer's work once per message (inbox) and counts metrics after the commit. */
  private async once<T>(
    message: IncomingMessage,
    work: (tx: Tx, onCommit: OnCommit) => Promise<T>,
  ): Promise<T> {
    const effects: (() => void)[] = [];
    const result = await handleOnce(this.db, CONSUMER, message, (tx: Tx) =>
      work(tx, (effect) => effects.push(effect)),
    );
    for (const effect of effects) effect();
    return result;
  }

  private async inTransaction<T>(work: (tx: Tx, onCommit: OnCommit) => Promise<T>): Promise<T> {
    const effects: (() => void)[] = [];
    const result = await this.db.transaction((tx) => work(tx, (effect) => effects.push(effect)));
    for (const effect of effects) effect();
    return result;
  }
}

function paymentCanceled(): AppError {
  return AppError.conflict(
    'payment_canceled',
    'This order was cancelled, so it can no longer be paid.',
  );
}
