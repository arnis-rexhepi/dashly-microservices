import { Inject, Injectable } from '@nestjs/common';
import { and, arrayContains, desc, sql, type SQL } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { restaurants } from '../db/schema.js';
import { DATABASE } from '../common/tokens.js';
import { searchWords, toPrefixTsQuery } from '../domain/text.js';
import { restaurantColumns } from '../restaurants/restaurant.repository.js';
import type { RestaurantRecord } from '../restaurants/restaurant-view.js';

export interface SearchFilters {
  q?: string;
  cuisine?: string;
}

export type SearchHit = RestaurantRecord & { relevance: number };

/** Public search queries over restaurants. */
@Injectable()
export class CatalogRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Restaurants that match the search text and cuisine. A word matches as a prefix
   * in the full-text index ("piz" finds "pizza"), or as a close spelling through
   * trigram similarity ("piza" finds "pizza").
   */
  async search(filters: SearchFilters): Promise<SearchHit[]> {
    const conditions: SQL[] = [];
    let relevance: SQL<number> = sql<number>`0`;

    const tsQuery = filters.q ? toPrefixTsQuery(filters.q) : null;
    if (filters.q && tsQuery) {
      const words = searchWords(filters.q).join(' ');
      const query = sql`to_tsquery('simple', ${tsQuery})`;
      conditions.push(
        sql`(${restaurants.searchDocument} @@ ${query} OR ${words} <% ${restaurants.searchText})`,
      );
      relevance = sql<number>`ts_rank(${restaurants.searchDocument}, ${query}) + word_similarity(${words}, ${restaurants.searchText})`;
    }
    if (filters.cuisine) conditions.push(arrayContains(restaurants.cuisines, [filters.cuisine]));

    return this.db
      .select({ ...restaurantColumns, relevance: relevance.mapWith(Number).as('relevance') })
      .from(restaurants)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(sql`relevance`));
  }

  /** Every cuisine with how many restaurants serve it, most common first. */
  async cuisines(): Promise<{ slug: string; count: number }[]> {
    const result = await this.db.execute<{ slug: string; count: number }>(sql`
      SELECT cuisine AS slug, count(*)::int AS count
      FROM ${restaurants}, unnest(${restaurants.cuisines}) AS cuisine
      GROUP BY cuisine
      ORDER BY count DESC, cuisine`);
    return result.rows;
  }
}
