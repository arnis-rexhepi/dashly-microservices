import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { OpeningHoursEntry } from '../domain/opening-hours.js';
import type { BoardStatus } from '../domain/board-rules.js';

// The shared outbox and inbox tables; exported here so drizzle-kit creates them too.
export { outbox, processedMessages } from '@dashly/node-kit';

/** Postgres full-text search document. Drizzle has no built-in type for it. */
const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
});

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/** One restaurant per partner account. */
export const restaurants = pgTable(
  'restaurants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id').notNull().unique(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    cuisines: text('cuisines')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    addressLine: text('address_line').notNull(),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    priceLevel: smallint('price_level').notNull().default(2),
    rating: doublePrecision('rating').notNull().default(0),
    ratingCount: integer('rating_count').notNull().default(0),
    deliveryFee: integer('delivery_fee').notNull(),
    minOrder: integer('min_order').notNull().default(0),
    currency: text('currency').notNull().default('EUR'),
    prepTimeMinutes: integer('prep_time_minutes').notNull(),
    coverColor: text('cover_color').notNull(),
    imageUrl: text('image_url'),
    isAcceptingOrders: boolean('is_accepting_orders').notNull().default(true),
    openingHours: jsonb('opening_hours').$type<OpeningHoursEntry[]>().notNull().default([]),
    // Search data, rebuilt whenever the restaurant or its menu changes
    // (see search-document.ts). Accents are removed before indexing.
    searchDocument: tsvector('search_document'),
    searchText: text('search_text').notNull().default(''),
    ...timestamps,
  },
  (t) => [
    index('restaurants_search_document_idx').using('gin', t.searchDocument),
    index('restaurants_search_text_trgm_idx').using('gin', t.searchText.op('gin_trgm_ops')),
    index('restaurants_cuisines_idx').using('gin', t.cuisines),
    check('restaurants_price_level_check', sql`${t.priceLevel} BETWEEN 1 AND 3`),
    check('restaurants_money_check', sql`${t.deliveryFee} >= 0 AND ${t.minOrder} >= 0`),
  ],
);

/** A section of the menu, such as "From the grill". */
export const menuCategories = pgTable(
  'menu_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    ...timestamps,
  },
  (t) => [index('menu_categories_restaurant_idx').on(t.restaurantId, t.position)],
);

/** A dish. Prices are integers in minor units (cents). */
export const menuItems = pgTable(
  'menu_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    // A category with dishes cannot be deleted; the API asks to move or delete them first.
    categoryId: uuid('category_id')
      .notNull()
      .references(() => menuCategories.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    price: integer('price').notNull(),
    imageUrl: text('image_url'),
    available: boolean('available').notNull().default(true),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    position: integer('position').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index('menu_items_restaurant_idx').on(t.restaurantId),
    index('menu_items_category_idx').on(t.categoryId, t.position),
    check('menu_items_price_check', sql`${t.price} >= 0`),
  ],
);

/** A dish line as the order service sent it in `order.paid`. */
export interface BoardItem {
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  notes?: string;
}

/** A delivery address as it travels in events. */
export interface BoardAddress {
  line: string;
  location: { lat: number; lng: number };
  notes?: string;
}

/**
 * The restaurant's order board: a local copy of each paid order, kept up to date by
 * events from the order and delivery services and by the restaurant's own actions.
 */
export const restaurantOrders = pgTable(
  'restaurant_orders',
  {
    orderId: uuid('order_id').primaryKey(),
    // No foreign key: an event must never fail because of the order it arrives in.
    restaurantId: uuid('restaurant_id').notNull(),
    status: text('status').$type<BoardStatus>().notNull(),
    customerName: text('customer_name').notNull(),
    items: jsonb('items').$type<BoardItem[]>().notNull(),
    total: integer('total').notNull(),
    currency: text('currency').notNull(),
    deliveryAddress: jsonb('delivery_address').$type<BoardAddress>().notNull(),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull(),
    respondBy: timestamp('respond_by', { withTimezone: true }).notNull(),
    prepTimeMinutes: integer('prep_time_minutes'),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    readyBy: timestamp('ready_by', { withTimezone: true }),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    pickedUpAt: timestamp('picked_up_at', { withTimezone: true }),
    courierName: text('courier_name'),
    courierVehicle: text('courier_vehicle'),
    cancellationReason: text('cancellation_reason'),
    ...timestamps,
  },
  (t) => [
    index('restaurant_orders_board_idx').on(t.restaurantId, t.status, t.placedAt),
    check(
      'restaurant_orders_status_check',
      sql`${t.status} IN ('new', 'preparing', 'ready', 'picked_up', 'delivered', 'cancelled', 'rejected')`,
    ),
  ],
);

export type RestaurantRow = typeof restaurants.$inferSelect;
export type MenuCategoryRow = typeof menuCategories.$inferSelect;
export type MenuItemRow = typeof menuItems.$inferSelect;
export type RestaurantOrderRow = typeof restaurantOrders.$inferSelect;
