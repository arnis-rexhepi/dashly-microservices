import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { getValidator } from '@dashly/contracts';
import {
  createLogger,
  createServer,
  handleShutdown,
  InboxCleanup,
  OutboxRelay,
  OutboxWriter,
  postgresCheck,
  RabbitClient,
  TokenVerifier,
  type Logger,
} from '@dashly/node-kit';
import { Redis } from 'ioredis';
import { AppModule } from './app.module.js';
import {
  BoardEventsHandler,
  CONSUMED_ROUTING_KEYS,
  EVENTS_QUEUE,
} from './board/board-events.handler.js';
import { RedisResponseCache } from './cache/response-cache.js';
import { systemClock } from './common/clock.js';
import { SharedFastifyAdapter } from './common/fastify-adapter.js';
import { NestPinoLogger } from './common/nest-logger.js';
import { readConfig, type Config } from './config.js';
import { createDatabase, runMigrations, type Database } from './db/client.js';
import { configureHttpApp } from './http-app.js';
import { telemetry } from './instrumentation.js';
import { LocalMediaStorage } from './media/media-storage.js';
import { readSeedFile, resolveSeedFile, seedDemoRestaurants } from './seed/demo-seed.js';

const SERVICE = 'restaurant';

/** Starts the service: database, seed data, HTTP API, event consumer and outbox relay. */
async function main(): Promise<void> {
  const config = readConfig();
  const logger = createLogger(SERVICE, config.LOG_LEVEL);
  const validator = getValidator();

  const { pool, db } = createDatabase(config.DATABASE_URL, logger);
  await runMigrations(pool);

  const outbox = new OutboxWriter(SERVICE, validator);
  if (config.SEED_DEMO_DATA) await seed(db, outbox, config, logger);

  const redis = new Redis(config.REDIS_URL, {
    // Fail fast while Redis is away instead of queueing commands: the cache then
    // falls back to the database, and requests do not hang.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: 300,
  });
  redis.on('error', (err: Error) => logger.debug({ err }, 'redis connection problem'));

  const rabbit = new RabbitClient({ url: config.RABBITMQ_URL, name: SERVICE, validator, logger });
  const server = createServer({
    service: SERVICE,
    version: config.SERVICE_VERSION,
    logger,
    checks: {
      database: postgresCheck(pool),
      rabbitmq: () => rabbit.assertHealthy(),
    },
  });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register({
      db,
      verifier: new TokenVerifier(config.AUTH_JWKS_URL),
      internalToken: config.INTERNAL_SERVICE_TOKEN,
      outbox,
      cache: new RedisResponseCache(redis, config.CACHE_TTL_SECONDS, logger),
      clock: systemClock,
      logger,
      media: new LocalMediaStorage(config.MEDIA_DIR),
    }),
    new SharedFastifyAdapter(server),
    { logger: new NestPinoLogger(logger) },
  );
  configureHttpApp(app, config.SERVICE_VERSION);

  rabbit.addConsumer({
    queue: EVENTS_QUEUE,
    bindings: CONSUMED_ROUTING_KEYS,
    handler: app.get(BoardEventsHandler).handle,
  });
  await rabbit.start();
  const relay = new OutboxRelay({ pool, publisher: rabbit, logger });
  relay.start();
  const inboxCleanup = new InboxCleanup({ pool, logger });
  inboxCleanup.start();

  await app.listen({ port: config.PORT, host: '0.0.0.0' });
  logger.info({ port: config.PORT }, 'restaurant service started');

  // Stop taking requests first, then stop the background work, then the connections.
  handleShutdown(app, logger, async () => {
    await relay.stop();
    await inboxCleanup.stop();
    await rabbit.close();
    redis.disconnect();
    await pool.end();
    await telemetry.shutdown();
  });
}

async function seed(
  db: Database,
  outbox: OutboxWriter,
  config: Config,
  logger: Logger,
): Promise<void> {
  const file = resolveSeedFile(config.SEED_FILE);
  if (!file) {
    logger.warn(
      { seedFile: config.SEED_FILE },
      'SEED_DEMO_DATA is on but no demo data file was found; skipping the seed',
    );
    return;
  }
  await seedDemoRestaurants(db, outbox, readSeedFile(file), logger);
}

main().catch((err: unknown) => {
  // The logger may not exist yet (for example with a bad config), so write plainly.
  process.stderr.write(
    `restaurant service failed to start: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`,
  );
  process.exit(1);
});
