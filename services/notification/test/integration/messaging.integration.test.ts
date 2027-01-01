import { randomUUID } from 'node:crypto';
import { getValidator } from '@dashly/contracts';
import { EVENTS_EXCHANGE, RabbitClient, deadLetterQueue, retryQueue } from '@dashly/node-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEventsHandler } from '../../src/consumer.js';
import type { Database } from '../../src/db/client.js';
import { EmailLog } from '../../src/email/email-log.js';
import type { Mailer, OutgoingEmail } from '../../src/email/mailer.js';
import { EmailNotifier } from '../../src/email/notifier.js';
import { LiveFanout } from '../../src/live/fanout.js';
import { Connection, Hub } from '../../src/live/hub.js';
import { KeyedThrottle } from '../../src/live/throttle.js';
import { ProjectionRepository } from '../../src/projections/repository.js';
import { FakeSocket } from '../unit/fake-socket.js';
import { example, silentLogger, users } from '../helpers.js';
import { createTestDatabase, eventually } from './setup.js';

// Runs the real wiring against RabbitMQ and Postgres:
//   RABBITMQ_URL=amqp://dashly:dashly-dev@localhost:5672 \
//   TEST_DATABASE_URL=postgres://postgres:dashly-dev-root@localhost:5435/postgres pnpm test
// It uses its own queue and routing keys, so no other service sees its messages.
const rabbitUrl = process.env.RABBITMQ_URL;
const adminUrl = process.env.TEST_DATABASE_URL;

/** Deletes the test queues through the management API; the AMQP client has no delete. */
async function deleteQueues(names: string[]): Promise<void> {
  const amqp = new URL(rabbitUrl!);
  const base = process.env.TEST_RABBITMQ_MANAGEMENT_URL ?? `http://${amqp.hostname}:15672`;
  const auth = Buffer.from(
    `${decodeURIComponent(amqp.username)}:${decodeURIComponent(amqp.password)}`,
  ).toString('base64');
  for (const name of names) {
    await fetch(`${base}/api/queues/%2F/${encodeURIComponent(name)}`, {
      method: 'DELETE',
      headers: { authorization: `Basic ${auth}` },
    });
  }
}

describe.skipIf(!rabbitUrl || !adminUrl)('notification wiring against RabbitMQ', () => {
  const queue = `test.notification.${randomUUID().slice(0, 8)}`;
  const key = (type: string) => `${queue}.${type}.v1`;
  const sent: OutgoingEmail[] = [];
  const mailer: Mailer = {
    provider: 'smtp',
    send: (email) => {
      sent.push(email);
      return Promise.resolve({ providerMessageId: null });
    },
    close: () => Promise.resolve(),
  };
  const hub = new Hub();
  const socket = new FakeSocket();
  let db: Database;
  let drop: (() => Promise<void>) | undefined;
  let rabbit: RabbitClient;

  beforeAll(async () => {
    ({ db, drop } = await createTestDatabase(adminUrl!));
    const repository = new ProjectionRepository(db);
    const emails = new EmailNotifier({
      directory: repository,
      log: new EmailLog(db),
      mailer,
      context: { webUrl: 'http://localhost:3000' },
      logger: silentLogger,
    });
    const fanout = new LiveFanout({
      hub,
      directory: repository,
      adminLocationThrottle: new KeyedThrottle(2_000),
    });

    const admin = new Connection(socket, users.admin);
    hub.add(admin);
    hub.subscribe(admin, 'admin');

    rabbit = new RabbitClient({
      url: rabbitUrl!,
      name: 'notification-test',
      validator: getValidator(),
      logger: silentLogger,
    });
    rabbit.addConsumer({
      queue,
      bindings: [`${queue}.#`],
      handler: createEventsHandler(db, emails),
    });
    rabbit.addLiveSubscriber({
      bindings: [`${queue}.#`],
      handler: async ({ envelope }) => void (await fanout.handle(envelope)),
    });
    await rabbit.start();
    await eventually(() => rabbit.assertHealthy());
  }, 20_000);

  afterAll(async () => {
    await rabbit?.close();
    await deleteQueues([
      queue,
      deadLetterQueue(queue),
      retryQueue(queue, 1),
      retryQueue(queue, 2),
      retryQueue(queue, 3),
    ]);
    await drop?.();
  });

  it('projects, emails and pushes a published event', { timeout: 20_000 }, async () => {
    const event = example('user.registered');
    event.id = randomUUID();
    event.data.userId = randomUUID();
    await rabbit.publish({
      exchange: EVENTS_EXCHANGE,
      routingKey: key('user.registered'),
      messageId: event.id,
      type: event.type,
      body: Buffer.from(JSON.stringify(event)),
      headers: {},
    });

    await eventually(() => expect(sent.map((e) => e.to)).toEqual(['arta@example.com']));
    await eventually(async () =>
      expect(await new ProjectionRepository(db).findUser(event.data.userId)).toMatchObject({
        email: 'arta@example.com',
      }),
    );
    await eventually(() =>
      expect(socket.sent).toContainEqual(
        expect.objectContaining({ type: 'event', topic: 'admin' }),
      ),
    );
  });
});
