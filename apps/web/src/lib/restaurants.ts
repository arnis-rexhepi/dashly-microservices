import type { OpeningHours, RestaurantSort, RestaurantSummary } from '@/lib/api/types';
import { formatOpensAt } from '@/lib/format/time';

/** "albanian" → "Albanian", "fast_food" → "Fast food". */
export function cuisineLabel(slug: string): string {
  const words = slug.replace(/[-_]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Cuisines with their own photo in the picker. Other tags (such as "chinese" or
 * "italian") always come with one of these, so every restaurant stays reachable.
 */
const CUISINE_PHOTOS = new Set([
  'albanian',
  'asian',
  'bakery',
  'breakfast',
  'burgers',
  'desserts',
  'fish',
  'greek',
  'grill',
  'healthy',
  'indian',
  'mexican',
  'pizza',
  'sushi',
]);

/** The photo for a cuisine in the picker, or null when there is none. */
export function cuisinePhoto(slug: string): string | null {
  return CUISINE_PHOTOS.has(slug) ? `/images/cuisines/${slug}.jpg` : null;
}

/** Delivery window shown on cards, from the kitchen's prep time plus a typical ride. */
export function deliveryWindow(prepTimeMinutes: number): string {
  const from = Math.max(10, Math.round(prepTimeMinutes / 5) * 5);
  return `${from}–${from + 10} min`;
}

/** "Closed · opens 10:00" or null when the restaurant is open. */
export function closedLabel(
  restaurant: Pick<RestaurantSummary, 'isOpen' | 'nextOpensAt'>,
  now: Date = new Date(),
): string | null {
  if (restaurant.isOpen) return null;
  return restaurant.nextOpensAt
    ? `Closed · ${formatOpensAt(restaurant.nextOpensAt, now)}`
    : 'Closed for now';
}

export type PriceLevel = 1 | 2 | 3;

/** What each price level means, shown as € signs with a per-person hint. */
export const PRICE_LEVELS: Record<PriceLevel, { symbol: string; hint: string }> = {
  1: { symbol: '€', hint: 'Usually under €8 per person' },
  2: { symbol: '€€', hint: 'Usually €8–15 per person' },
  3: { symbol: '€€€', hint: 'Usually over €15 per person' },
};

/**
 * One day's opening hours as text, such as "09:00–midnight" or "Closed".
 * A closing time of 00:00 means the kitchen closes at midnight.
 */
export function hoursFor(hours: OpeningHours[], day: number): string {
  const slots = hours.filter((entry) => entry.day === day);
  if (slots.length === 0) return 'Closed';
  if (slots.some((slot) => slot.open === '00:00' && slot.close === '24:00')) return 'Open 24 hours';
  return slots
    .map((slot) => {
      const close = slot.close === '00:00' || slot.close === '24:00' ? 'midnight' : slot.close;
      return `${slot.open}–${close}`;
    })
    .join(', ');
}

/** The short line on a restaurant page: "Today 09:00–23:00", "Open 24 hours" or "Closed today". */
export function todayHoursLabel(hours: OpeningHours[], day: number): string {
  const text = hoursFor(hours, day);
  if (text === 'Closed') return 'Closed today';
  if (text === 'Open 24 hours') return text;
  return `Today ${text}`;
}

/** Restaurants per page on the home page. */
export const BROWSE_PAGE_SIZE = 24;

/** The ways customers can sort the home page, with their labels. */
export const SORT_OPTIONS: { value: RestaurantSort; label: string }[] = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'rating', label: 'Top rated' },
  { value: 'delivery_time', label: 'Fastest delivery' },
];

/** True for a sort value the API accepts, so a hand-edited URL cannot break the page. */
export function isSortOption(value: string | undefined): value is RestaurantSort {
  return SORT_OPTIONS.some((option) => option.value === value);
}
