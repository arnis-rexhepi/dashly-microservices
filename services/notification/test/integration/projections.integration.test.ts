import { randomUUID } from 'node:crypto';
import type { EventEnvelope, EventType } from '@dashly/contracts';
import type { IncomingMessage } from '@dashly/node-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventsHandler } from '../../src/consumer.js';
import type { Database } from '../../src/db/client.js';
import { emailLog } from '../../src/db/schema.js';
import { EmailLog } from '../../src/email/email-log.js';
import { SmtpMailer, type Mailer, type OutgoingEmail } from '../../src/email/mailer.js';
import { EmailNotifier } from '../../src/email/notifier.js';
import { NotYetKnownError } from '../../src/errors.js';
import { ProjectionRepository } from '../../src/projections/repository.js';
import { example, silentLogger } from '../helpers.js';
import { createTestDatabase, eventually } from './setup.js';

// Runs against the local Postgres, and optionally Mailpit:
//   TEST_DATABASE_URL=postgres://postgres:dashly-dev-root@localhost:5435/postgres \
//   TEST_SMTP_URL=smtp://localhost:1025 TEST_MAILPIT_URL=http://localhost:8025 pnpm test
const adminUrl = process.env.TEST_DATABASE_URL;
const smtpUrl = process.env.TEST_SMTP_URL;
const mailpitUrl = process.env.TEST_MAILPIT_URL;

/** Keeps a copy of every email and passes it on to SMTP when one is configured. */
class TeeMailer implements Mailer {
  readonly provider = 'smtp';
  readonly sent: OutgoingEmail[] = [];
  private readonly smtp = smtpUrl ? new SmtpMailer(smtpUrl, 'Dashly <orders@dashly.test>') : null;

  async send(email: OutgoingEmail): Promise<{ providerMessageId: string | null }> {
    this.sent.push(email);
    return this.smtp ? this.smtp.send(email) : { providerMessageId: null };
  }
  async close(): Promise<void> {
    await this.smtp?.close();
  }
}

/** Gives the example message a fresh id and lets the test change its data. */
function fresh<T extends EventType>(
  type: T,
  change: (data: EventEnvelope<T>['data']) => void,
): IncomingMessage {
  const envelope = example(type);
  envelope.id = randomUUID();
  change(envelope.data);
  return { envelope, attempt: 0 };
}

describe.skipIf(!adminUrl)('projections and emails against Postgres', () => {
  let db: Database;
  let drop: (() => Promise<void>) | undefined;
  let handle: ReturnType<typeof createEventsHandler>;
  let repo: ProjectionRepository;
  const mailer = new TeeMailer();
  // Unique ids per run, so Mailpit searches only find this run's emails.
  const ids = {
    customer: randomUUID(),
    order: randomUUID(),
    restaurant: randomUUID(),
    owner: randomUUID(),
    courier: randomUUID(),
  };
  const email = `ana.${ids.customer.slice(0, 8)}@example.com`;

  beforeAll(async () => {
    ({ db, drop } = await createTestDatabase(adminUrl!));
    repo = new ProjectionRepository(db);
    const notifier = new EmailNotifier({
      directory: repo,
      log: new EmailLog(db),
      mailer,
      context: { webUrl: 'http://localhost:3000' },
      logger: silentLogger,
    });
    handle = createEventsHandler(db, notifier);
  });

  afterAll(async () => {
    await mailer.close();
    if (mailpitUrl) {
      const query = encodeURIComponent(`to:"${email}"`);
      await fetch(`${mailpitUrl}/api/v1/search?query=${query}`, { method: 'DELETE' });
    }
    await drop?.();
  });

  it('builds the projections and answers access questions', async () => {
    await handle(
      fresh('user.registered', (d) => Object.assign(d, { userId: ids.customer, email })),
    );
    await handle(
      fresh('restaurant.created', (d) =>
        Object.assign(d, { restaurantId: ids.restaurant, ownerId: ids.owner }),
      ),
    );

    // The courier is assigned before the order is known: retried later, nothing saved.
    const early = fresh('delivery.courier_assigned', (d) =>
      Object.assign(d, { orderId: ids.order, courierId: ids.courier }),
    );
    await expect(handle(early)).rejects.toBeInstanceOf(NotYetKnownError);

    await handle(
      fresh('order.created', (d) =>
        Object.assign(d, {
          orderId: ids.order,
          customerId: ids.customer,
          restaurantId: ids.restaurant,
        }),
      ),
    );
    await handle({ ...early, attempt: 1 });

    expect(await repo.orderFacts(ids.order)).toEqual({
      customerId: ids.customer,
      restaurantId: ids.restaurant,
      courierId: ids.courier,
      restaurantOwnerId: ids.owner,
    });
    expect(await repo.restaurantsOwnedBy(ids.owner)).toEqual([ids.restaurant]);
    expect(await repo.findUser(ids.customer)).toMatchObject({ email });
  });

  it('acknowledges a repeated projection message as a duplicate', async () => {
    const message = fresh('restaurant.created', (d) =>
      Object.assign(d, { restaurantId: randomUUID(), ownerId: ids.owner }),
    );
    await handle(message);
    await expect(handle(message)).rejects.toThrow('message already processed');
  });

  it('sends the order confirmation once, even when the message comes twice', async () => {
    const paid = fresh('order.paid', (d) =>
      Object.assign(d, {
        orderId: ids.order,
        customerId: ids.customer,
        restaurantId: ids.restaurant,
      }),
    );
    const before = mailer.sent.length;
    await handle(paid);
    await handle({ ...paid, attempt: 1 });

    const confirmations = mailer.sent.slice(before);
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toMatchObject({
      to: email,
      subject: 'Your order from Qebaptore te Sheshi is confirmed',
    });
    const rows = await db.select().from(emailLog);
    expect(rows.find((row) => row.messageId === paid.envelope.id)).toMatchObject({
      status: 'sent',
      template: 'order_confirmed',
    });
  });

  it('keeps the user from the event when the same user signs in', async () => {
    await repo.rememberUser({
      id: ids.customer,
      email: 'other@example.com',
      name: 'Other',
      role: 'customer',
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(await repo.findUser(ids.customer)).toMatchObject({ email });
  });

  it.skipIf(!smtpUrl || !mailpitUrl)('delivers the emails to Mailpit', async () => {
    const subjects = await eventually(async () => {
      const query = encodeURIComponent(`to:"${email}"`);
      const response = await fetch(`${mailpitUrl}/api/v1/search?query=${query}`);
      const body = (await response.json()) as { messages: { Subject: string }[] };
      const found = body.messages.map((m) => m.Subject).sort();
      expect(found).toEqual([
        'Welcome to Dashly',
        'Your order from Qebaptore te Sheshi is confirmed',
      ]);
      return found;
    });
    expect(subjects).toHaveLength(2);
  });
});
