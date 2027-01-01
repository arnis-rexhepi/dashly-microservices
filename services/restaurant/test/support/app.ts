import { createLogger, createServer, OutboxWriter } from '@dashly/node-kit';
import { getValidator } from '@dashly/contracts';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { BoardRepository } from '../../src/board/board.repository.js';
import { NoopResponseCache } from '../../src/cache/response-cache.js';
import { CatalogRepository } from '../../src/catalog/catalog.repository.js';
import { SharedFastifyAdapter } from '../../src/common/fastify-adapter.js';
import type { Database } from '../../src/db/client.js';
import { configureHttpApp } from '../../src/http-app.js';
import { MenuRepository } from '../../src/restaurants/menu.repository.js';
import { RestaurantRepository } from '../../src/restaurants/restaurant.repository.js';
import {
  FakeBoard,
  FakeDatabase,
  FakeMediaStorage,
  FakeMenus,
  FakeRestaurants,
  fakeVerifier,
  NOW,
} from './fakes.js';

/** The internal key the test app expects on `/internal/...` routes. */
export const TEST_INTERNAL_TOKEN = 'internal-test-token';

export interface TestApp {
  app: NestFastifyApplication;
  db: FakeDatabase;
  restaurants: FakeRestaurants;
  menus: FakeMenus;
  board: FakeBoard;
  media: FakeMediaStorage;
}

/**
 * The real Nest app (guards, pipes, filters, controllers, services) on the real
 * node-kit Fastify server, with in-memory repositories instead of Postgres.
 */
export async function createTestApp(): Promise<TestApp> {
  const logger = createLogger('restaurant', 'silent');
  const db = new FakeDatabase();
  const restaurants = new FakeRestaurants();
  const menus = new FakeMenus();
  const board = new FakeBoard();
  const media = new FakeMediaStorage();

  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.register({
        db: db as unknown as Database,
        verifier: fakeVerifier,
        outbox: new OutboxWriter('restaurant', getValidator()),
        cache: new NoopResponseCache(),
        clock: { now: () => NOW },
        logger,
        media,
        internalToken: TEST_INTERNAL_TOKEN,
      }),
    ],
  })
    .overrideProvider(RestaurantRepository)
    .useValue(restaurants)
    .overrideProvider(MenuRepository)
    .useValue(menus)
    .overrideProvider(BoardRepository)
    .useValue(board)
    .overrideProvider(CatalogRepository)
    .useValue({
      search: () =>
        Promise.resolve([...restaurants.rows.values()].map((r) => ({ ...r, relevance: 0 }))),
      cuisines: () => Promise.resolve([{ slug: 'albanian', count: 2 }]),
    })
    .compile();

  const server = createServer({ service: 'restaurant', version: 'test', logger });
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new SharedFastifyAdapter(server),
    { logger: false },
  );
  configureHttpApp(app, 'test');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return { app, db, restaurants, menus, board, media };
}
