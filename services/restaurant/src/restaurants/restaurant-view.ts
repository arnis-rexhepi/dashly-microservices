import type { MenuCategoryRow, MenuItemRow, RestaurantRow } from '../db/schema.js';
import { distanceMeters, type GeoPoint } from '../domain/geo.js';
import { getOpenStatus } from '../domain/opening-hours.js';
import type {
  AdminRestaurantDto,
  MenuCategoryDto,
  MenuItemDto,
  PartnerRestaurantDto,
  RestaurantDetailDto,
  RestaurantSummaryDto,
} from './dto/restaurant.response.js';

/** Restaurant columns the API shows; the search columns stay inside the database. */
export type RestaurantRecord = Omit<RestaurantRow, 'searchDocument' | 'searchText'>;

/** Turns a stored restaurant into the public summary, with its open state at `now`. */
export function toSummary(
  row: RestaurantRecord,
  now: Date,
  origin?: GeoPoint,
): RestaurantSummaryDto {
  const status = getOpenStatus(row.openingHours, now);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    cuisines: row.cuisines,
    address: { line: row.addressLine, location: { lat: row.lat, lng: row.lng } },
    priceLevel: row.priceLevel,
    rating: row.rating,
    ratingCount: row.ratingCount,
    deliveryFee: row.deliveryFee,
    minOrder: row.minOrder,
    currency: row.currency,
    prepTimeMinutes: row.prepTimeMinutes,
    coverColor: row.coverColor,
    imageUrl: row.imageUrl,
    // A paused restaurant shows as closed to customers, whatever its hours say.
    isOpen: status.isOpen && row.isAcceptingOrders,
    nextOpensAt: status.nextOpensAt,
    ...(origin ? { distanceMeters: distanceMeters(origin, { lat: row.lat, lng: row.lng }) } : {}),
  };
}

function toMenuItem(item: MenuItemRow): MenuItemDto {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    price: item.price,
    imageUrl: item.imageUrl,
    available: item.available,
    tags: item.tags,
  };
}

/** Groups dishes under their categories, both already in menu order. */
export function toMenu(
  categories: readonly MenuCategoryRow[],
  items: readonly MenuItemRow[],
  { includeEmpty }: { includeEmpty: boolean },
): MenuCategoryDto[] {
  return categories
    .map((category) => ({
      id: category.id,
      name: category.name,
      items: items.filter((item) => item.categoryId === category.id).map(toMenuItem),
    }))
    .filter((category) => includeEmpty || category.items.length > 0);
}

/** The public restaurant page. Empty categories are hidden from customers. */
export function toDetail(
  row: RestaurantRecord,
  categories: readonly MenuCategoryRow[],
  items: readonly MenuItemRow[],
  now: Date,
): RestaurantDetailDto {
  return {
    ...toSummary(row, now),
    openingHours: row.openingHours,
    menu: toMenu(categories, items, { includeEmpty: false }),
  };
}

/** The partner's own restaurant, including empty categories they are still filling. */
export function toPartnerView(
  row: RestaurantRecord,
  categories: readonly MenuCategoryRow[],
  items: readonly MenuItemRow[],
  now: Date,
): PartnerRestaurantDto {
  return {
    ...toSummary(row, now),
    openingHours: row.openingHours,
    menu: toMenu(categories, items, { includeEmpty: true }),
    isAcceptingOrders: row.isAcceptingOrders,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** A row of the admin list. */
export function toAdminView(row: RestaurantRecord, now: Date): AdminRestaurantDto {
  return {
    ...toSummary(row, now),
    ownerId: row.ownerId,
    isAcceptingOrders: row.isAcceptingOrders,
    createdAt: row.createdAt.toISOString(),
  };
}
