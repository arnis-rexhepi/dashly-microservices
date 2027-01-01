import { TokenVerifier, createLogger, handleShutdown, loadConfig } from '@dashly/node-kit';
import { Redis } from 'ioredis';
import { buildApp } from './app.js';
import { configSchema } from './config.js';
import { telemetry } from './instrumentation.js';
import { createMetricsServer } from './metrics-server.js';
import { readinessChecks } from './readiness.js';

const config = loadConfig(configSchema);
const logger = createLogger('gateway', config.LOG_LEVEL);

// Rate limiting must never make requests wait for Redis: commands fail at once
// while it is down (and the limiter lets the request through), instead of
// queueing until it comes back.
const redis = new Redis(config.REDIS_URL, {
  enableOfflineQueue: false,
  maxRetriesPerRequest: 1,
  connectTimeout: 2_000,
  commandTimeout: 500,
});
let redisDown = false;
redis.on('error', (err) => {
  // ioredis reports every failed reconnect; one line per outage is enough.
  if (!redisDown) logger.warn({ err }, 'redis unavailable, rate limits are off until it returns');
  redisDown = true;
});
redis.on('ready', () => {
  if (redisDown) logger.info('redis is back, rate limits are on again');
  redisDown = false;
});

const app = await buildApp({
  config,
  logger,
  verifier: new TokenVerifier(config.AUTH_JWKS_URL),
  redis,
  checks: readinessChecks({ redis, jwksUrl: config.AUTH_JWKS_URL }),
});
const metricsApp = createMetricsServer(logger);

handleShutdown(app, logger, async () => {
  await metricsApp.close();
  redis.disconnect();
  await telemetry.shutdown();
});

await app.listen({ host: '0.0.0.0', port: config.PORT });
await metricsApp.listen({ host: '0.0.0.0', port: config.METRICS_PORT });
