import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '@dashly/node-kit';
import type { ResponseCache } from '../cache/response-cache.js';
import type { Clock } from '../common/clock.js';
import { paginate, type Page } from '../common/pagination.js';
import { CLOCK, RESPONSE_CACHE } from '../common/tokens.js';
import type { GeoPoint } from '../domain/geo.js';
import { sortRestaurants } from '../domain/ranking.js';
import { cuisineName } from '../domain/text.js';
import type {
  CuisineDto,
  RestaurantDetailDto,
  RestaurantSummaryDto,
} from '../restaurants/dto/restaurant.response.js';
import { MenuRepository } from '../restaurants/menu.repository.js';
import { RestaurantRepository } from '../restaurants/restaurant.repository.js';
import { toDetail, toSummary } from '../restaurants/restaurant-view.js';
import { CatalogRepository } from './catalog.repository.js';
import type { ListRestaurantsQuery } from './dto/list-restaurants.query.js';

/** The public side: search, restaurant pages and cuisines, cached for a few seconds. */
@Injectable()
export class CatalogService {
  constructor(
    private readonly catalog: CatalogRepository,
    private readonly restaurants: RestaurantRepository,
    private readonly menus: MenuRepository,
    @Inject(RESPONSE_CACHE) private readonly cache: ResponseCache,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Searches, filters, sorts and pages the restaurant list. */
  async list(query: ListRestaurantsQuery): Promise<Page<RestaurantSummaryDto>> {
    const origin = originOf(query);
    if (query.sort === 'distance' && !origin) {
      throw AppError.validation({
        lat: 'is required to sort by distance',
        lng: 'is required to sort by distance',
      });
    }
    const key = `list:${JSON.stringify([query.q?.trim() ?? '', query.cuisine, query.openNow, query.sort, origin, query.page, query.pageSize])}`;
    return this.cache.getOrLoad(key, () => this.search(query, origin));
  }

  /**
   * Opening hours are evaluated in TypeScript, where the rules are unit tested, so
   * the "open now" filter and the open-first sort run on the filtered candidates
   * after SQL. A city has hundreds of restaurants, not millions, and the result is
   * cached, so this stays cheap.
   */
  private async search(
    query: ListRestaurantsQuery,
    origin: GeoPoint | undefined,
  ): Promise<Page<RestaurantSummaryDto>> {
    const now = this.clock.now();
    const hits = await this.catalog.search({
      q: query.q?.trim() || undefined,
      cuisine: query.cuisine,
    });
    const candidates = hits
      .map((hit) => {
        const summary = toSummary(hit, now, origin);
        return { ...summary, relevance: hit.relevance, summary };
      })
      .filter((candidate) => !query.openNow || candidate.isOpen);
    const sorted = sortRestaurants(candidates, query.sort).map((candidate) => candidate.summary);
    return paginate(sorted, query.page, query.pageSize);
  }

  /** One restaurant with its menu. */
  async detail(slug: string): Promise<RestaurantDetailDto> {
    return this.cache.getOrLoad(`detail:${slug}`, async () => {
      const restaurant = await this.restaurants.findBySlug(slug);
      if (!restaurant) throw AppError.notFound('Restaurant');
      const { categories, items } = await this.menus.findMenu(restaurant.id);
      return toDetail(restaurant, categories, items, this.clock.now());
    });
  }

  /** Cuisines with restaurant counts, for the filter chips. */
  async cuisines(): Promise<CuisineDto[]> {
    return this.cache.getOrLoad('cuisines', async () => {
      const rows = await this.catalog.cuisines();
      return rows.map((row) => ({ slug: row.slug, name: cuisineName(row.slug), count: row.count }));
    });
  }
}

function originOf(query: ListRestaurantsQuery): GeoPoint | undefined {
  return query.lat !== undefined && query.lng !== undefined
    ? { lat: query.lat, lng: query.lng }
    : undefined;
}
