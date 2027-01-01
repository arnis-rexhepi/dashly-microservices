/** How the restaurant list can be ordered. */
export const SORT_OPTIONS = ['recommended', 'rating', 'delivery_time', 'distance'] as const;
export type SortOption = (typeof SORT_OPTIONS)[number];

/**
 * A restaurant with few ratings is pulled towards this average, so 5.0 from three
 * people does not outrank 4.8 from two thousand (a Bayesian average).
 */
export const RATING_PRIOR_MEAN = 4.2;
export const RATING_PRIOR_WEIGHT = 50;

/** Average courier speed in town, used to turn distance into minutes. */
const CITY_SPEED_METERS_PER_MINUTE = 20_000 / 60;

/** The fields the sort orders look at. */
export interface Rankable {
  name: string;
  isOpen: boolean;
  rating: number;
  ratingCount: number;
  prepTimeMinutes: number;
  distanceMeters?: number;
  /** How well the restaurant matches the search text; absent without a search. */
  relevance?: number;
}

/** Rating adjusted for how many people rated: more ratings, more trust. */
export function ratingScore(rating: number, ratingCount: number): number {
  const count = Math.max(0, ratingCount);
  return (RATING_PRIOR_MEAN * RATING_PRIOR_WEIGHT + rating * count) / (RATING_PRIOR_WEIGHT + count);
}

/** Rough minutes until the food arrives: preparation plus the ride, when the distance is known. */
export function estimatedDeliveryMinutes(prepTimeMinutes: number, distance?: number): number {
  const ride = distance === undefined ? 0 : Math.ceil(distance / CITY_SPEED_METERS_PER_MINUTE);
  return prepTimeMinutes + ride;
}

type Compare = (a: Rankable, b: Rankable) => number;

const byName: Compare = (a, b) => a.name.localeCompare(b.name);
const openFirst: Compare = (a, b) => Number(b.isOpen) - Number(a.isOpen);
const byRelevance: Compare = (a, b) => (b.relevance ?? 0) - (a.relevance ?? 0);
const byScore: Compare = (a, b) =>
  ratingScore(b.rating, b.ratingCount) - ratingScore(a.rating, a.ratingCount);
const byRating: Compare = (a, b) => b.rating - a.rating || b.ratingCount - a.ratingCount;
const byDeliveryTime: Compare = (a, b) =>
  estimatedDeliveryMinutes(a.prepTimeMinutes, a.distanceMeters) -
  estimatedDeliveryMinutes(b.prepTimeMinutes, b.distanceMeters);
const byDistance: Compare = (a, b) =>
  (a.distanceMeters ?? Number.POSITIVE_INFINITY) - (b.distanceMeters ?? Number.POSITIVE_INFINITY);

const ORDERS: Record<SortOption, Compare[]> = {
  // Open places first, then the best search match, then the most trusted rating.
  recommended: [openFirst, byRelevance, byScore, byName],
  rating: [byRating, byName],
  delivery_time: [byDeliveryTime, byScore, byName],
  distance: [byDistance, byScore, byName],
};

/** Returns a sorted copy; the name is the last tie-breaker so pages never shuffle. */
export function sortRestaurants<T extends Rankable>(items: readonly T[], sort: SortOption): T[] {
  const compares = ORDERS[sort];
  return [...items].sort((a, b) => {
    for (const compare of compares) {
      const result = compare(a, b);
      if (result !== 0) return result;
    }
    return 0;
  });
}
