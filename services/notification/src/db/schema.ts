import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// The inbox table from node-kit makes every consumed message count once. There is
// no outbox table: this service only reads events and never publishes any.
export { processedMessages } from '@dashly/node-kit';

/** A local copy of each account, filled from `user.registered`, so emails know where to go. */
export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Who owns which restaurant, filled from `restaurant.created`. */
export const restaurants = pgTable(
  'restaurants',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('restaurants_owner_idx').on(t.ownerId)],
);

/** One line of the order summary kept for emails. */
export interface OrderLine {
  name: string;
  quantity: number;
  unitPrice: number;
}

/**
 * Who may watch an order, plus a short summary for emails. Created from
 * `order.created`; the courier is filled in by `delivery.courier_assigned`.
 */
export const orderAccess = pgTable(
  'order_access',
  {
    orderId: uuid('order_id').primaryKey(),
    customerId: uuid('customer_id').notNull(),
    restaurantId: uuid('restaurant_id').notNull(),
    courierId: uuid('courier_id'),
    restaurantName: text('restaurant_name').notNull(),
    items: jsonb('items').$type<OrderLine[]>().notNull(),
    total: integer('total').notNull(),
    currency: text('currency').notNull(),
    deliveryAddress: text('delivery_address').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('order_access_customer_idx').on(t.customerId),
    index('order_access_courier_idx').on(t.courierId),
  ],
);

/** Sending state of one email: `sending` while in flight, then `sent` or `failed`. */
export type EmailStatus = 'sending' | 'sent' | 'failed';

/**
 * One row per (message, template), so a redelivered message never sends the same
 * email twice. The row is claimed before sending and marked `sent` afterwards.
 */
export const emailLog = pgTable(
  'email_log',
  {
    messageId: uuid('message_id').notNull(),
    template: text('template').notNull(),
    recipient: text('recipient').notNull(),
    status: text('status').$type<EmailStatus>().notNull(),
    attempts: integer('attempts').notNull().default(1),
    providerMessageId: text('provider_message_id'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.template] })],
);
