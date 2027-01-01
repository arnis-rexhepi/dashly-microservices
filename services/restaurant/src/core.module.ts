import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { Logger, OutboxWriter } from '@dashly/node-kit';
import type { ResponseCache } from './cache/response-cache.js';
import type { RequestVerifier } from './common/auth.js';
import type { Clock } from './common/clock.js';
import {
  CLOCK,
  DATABASE,
  INTERNAL_TOKEN,
  LOGGER,
  MEDIA_STORAGE,
  OUTBOX_WRITER,
  RESPONSE_CACHE,
  TOKEN_VERIFIER,
} from './common/tokens.js';
import type { Database } from './db/client.js';
import type { MediaStorage } from './media/media-storage.js';

/** Everything the app needs from the outside world. main.ts builds the real ones; tests pass fakes. */
export interface AppDependencies {
  db: Database;
  verifier: RequestVerifier;
  outbox: OutboxWriter;
  cache: ResponseCache;
  clock: Clock;
  logger: Logger;
  /** Where uploaded photos are kept. */
  media: MediaStorage;
  /** The shared key other services send to reach `/internal/...` routes. */
  internalToken: string;
}

/** Makes the shared infrastructure injectable everywhere. */
@Global()
@Module({})
export class CoreModule {
  static forRoot(deps: AppDependencies): DynamicModule {
    const providers = [
      { provide: DATABASE, useValue: deps.db },
      { provide: TOKEN_VERIFIER, useValue: deps.verifier },
      { provide: OUTBOX_WRITER, useValue: deps.outbox },
      { provide: RESPONSE_CACHE, useValue: deps.cache },
      { provide: CLOCK, useValue: deps.clock },
      { provide: LOGGER, useValue: deps.logger },
      { provide: MEDIA_STORAGE, useValue: deps.media },
      { provide: INTERNAL_TOKEN, useValue: deps.internalToken },
    ];
    return { module: CoreModule, providers, exports: providers.map((p) => p.provide) };
  }
}
