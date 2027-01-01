import { cache } from 'react';
import { gatewayUrl } from '@/lib/config/runtime';
import { withQuery } from './client';
import { ApiError, networkError, parseApiError } from './errors';
import type {
  Cuisine,
  Paginated,
  RestaurantDetail,
  RestaurantQuery,
  RestaurantSummary,
} from './types';

/**
 * Server-side reads for public pages. They call the gateway directly so the
 * home and restaurant pages arrive fully rendered and can be indexed.
 */
async function gatewayGet<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${gatewayUrl()}/api${path}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw networkError();
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw parseApiError(response.status, body, response.headers);
  }
  return body as T;
}

/** Runs a read and returns null instead of throwing, for pages that can recover on the client. */
export async function tryRead<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

export const getRestaurants = (query: RestaurantQuery) =>
  gatewayGet<Paginated<RestaurantSummary>>(
    withQuery('/restaurants', { ...query, openNow: query.openNow ? 'true' : undefined }),
  );

export const getCuisines = () => gatewayGet<Cuisine[]>('/restaurants/cuisines');

/** Cached per request, so metadata and the page share one call. */
export const getRestaurant = cache((slug: string) =>
  gatewayGet<RestaurantDetail>(`/restaurants/${encodeURIComponent(slug)}`),
);
