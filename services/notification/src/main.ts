import { getValidator } from '@dashly/contracts';
import {
  createLogger,
  handleShutdown,
  InboxCleanup,
  postgresCheck,
  RabbitClient,
  TokenVerifier,
} from '@dashly/node-kit';
import { buildApp } from './app.js';
import { readConfig } from './config.js';
import { createEventsHandler, EVENTS_BINDINGS, EVENTS_QUEUE, LIVE_BINDINGS } from './consumer.js';
import { createDatabase, runMigrations } from './db/client.js';
import { EmailLog } from './email/email-log.js';
import { createMailer } from './email/mailer.js';
import { EmailNotifier } from './email/notifier.js';
import { telemetry } from './instrumentation.js';
import { LiveFanout } from './live/fanout.js';
import { Hub } from './live/hub.js';
import { KeyedThrottle } from './live/throttle.js';
import { ProjectionRepository } from './projections/repository.js';

const config = readConfig();
const logger = createLogger('notification', config.LOG_LEVEL);

const { db, pool } = createDatabase(config.DATABASE_URL, logger);
await runMigrations(pool);

const inboxCleanup = new InboxCleanup({ pool, logger });

const repository = new ProjectionRepository(db);
const hub = new Hub();
const mailer = createMailer({
  resendApiKey: config.RESEND_API_KEY,
  smtpUrl: config.SMTP_URL,
  from: config.EMAIL_FROM,
});
const emails = new EmailNotifier({
  directory: repository,
  log: new EmailLog(db),
  mailer,
  context: { webUrl: config.PUBLIC_WEB_URL },
  logger,
});

// Courier positions reach the admin feed at most once per courier every 2 seconds.
const adminLocationThrottle = new KeyedThrottle(2_000);
const pruneThrottle = setInterval(() => adminLocationThrottle.prune(), 60_000);
pruneThrottle.unref();
const fanout = new LiveFanout({ hub, directory: repository, adminLocationThrottle });

const rabbit = new RabbitClient({
  url: config.RABBITMQ_URL,
  name: 'notification',
  validator: getValidator(),
  logger,
});
// Durable and shared: projections and emails, each message handled by one replica.
rabbit.addConsumer({
  queue: EVENTS_QUEUE,
  bindings: EVENTS_BINDINGS,
  handler: createEventsHandler(db, emails),
});
// Private to this replica: every event, pushed to the sockets this replica holds.
rabbit.addLiveSubscriber({
  bindings: LIVE_BINDINGS,
  handler: async ({ envelope }) => {
    await fanout.handle(envelope);
  },
});

const app = await buildApp({
  version: config.SERVICE_VERSION,
  logger,
  hub,
  verifier: new TokenVerifier(config.AUTH_JWKS_URL),
  directory: repository,
  checks: {
    postgres: postgresCheck(pool),
    rabbitmq: () => rabbit.assertHealthy(),
  },
});

handleShutdown(app, logger, async () => {
  clearInterval(pruneThrottle);
  await inboxCleanup.stop();
  await rabbit.close();
  await mailer.close();
  await pool.end();
  await telemetry.shutdown();
});

await rabbit.start();
inboxCleanup.start();
await app.listen({ host: '0.0.0.0', port: config.PORT });
logger.info({ port: config.PORT, emailProvider: mailer.provider }, 'notification service started');
