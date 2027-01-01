import { getValidator } from '@dashly/contracts';
import {
  createLogger,
  handleShutdown,
  InboxCleanup,
  loadConfig,
  OutboxRelay,
  OutboxWriter,
  postgresCheck,
  RabbitClient,
  TokenVerifier,
} from '@dashly/node-kit';
import { buildApp } from './app.js';
import { configSchema } from './config.js';
import { createDatabase, runMigrations } from './db/client.js';
import { telemetry } from './instrumentation.js';
import { paymentConsumer } from './messaging/consumer.js';
import { PaymentRepository } from './payments/repository.js';
import { PaymentService } from './payments/service.js';
import { createProvider } from './providers/index.js';
import { StripeWebhookVerifier } from './providers/stripe-webhooks.js';

const config = loadConfig(configSchema);
const logger = createLogger('payment', config.LOG_LEVEL);

const { pool, db } = createDatabase(config.DATABASE_URL, logger);
await runMigrations(pool);
logger.info('database migrations applied');

const validator = getValidator();
const provider = createProvider(config.STRIPE_SECRET_KEY, logger);
const service = new PaymentService({
  db,
  repo: new PaymentRepository(db),
  provider,
  outbox: new OutboxWriter('payment', validator),
  logger,
  publishableKey: config.STRIPE_PUBLISHABLE_KEY,
});

const webhookVerifier = config.STRIPE_WEBHOOK_SECRET
  ? new StripeWebhookVerifier(config.STRIPE_WEBHOOK_SECRET)
  : undefined;
if (provider.name === 'stripe' && !webhookVerifier) {
  logger.warn(
    'STRIPE_WEBHOOK_SECRET is not set: payments are only recorded through the confirm endpoint',
  );
}

const rabbit = new RabbitClient({ url: config.RABBITMQ_URL, name: 'payment', validator, logger });
rabbit.addConsumer(paymentConsumer(service));
const relay = new OutboxRelay({ pool, publisher: rabbit, logger });
const inboxCleanup = new InboxCleanup({ pool, logger });

const app = await buildApp({
  logger,
  version: config.SERVICE_VERSION,
  auth: new TokenVerifier(config.AUTH_JWKS_URL),
  service,
  webhookVerifier,
  checks: {
    database: postgresCheck(pool),
    rabbitmq: () => rabbit.assertHealthy(),
  },
});

await rabbit.start();
relay.start();
inboxCleanup.start();
await app.listen({ host: '0.0.0.0', port: config.PORT });

handleShutdown(app, logger, async () => {
  await relay.stop();
  await inboxCleanup.stop();
  await rabbit.close();
  await pool.end();
  await telemetry.shutdown();
});
