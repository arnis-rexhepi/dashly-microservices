import type { AuthUser } from '@dashly/node-kit';

/**
 * A channel a socket can listen to. `order`, `restaurant`, `courier` and `user`
 * carry an id; `admin` is the single live feed of every event.
 */
export type Topic =
  | { kind: 'order'; id: string }
  | { kind: 'restaurant'; id: string }
  | { kind: 'courier'; id: string }
  | { kind: 'user'; id: string }
  | { kind: 'admin' };

export const ADMIN_TOPIC = 'admin';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS_WITH_ID = new Set(['order', 'restaurant', 'courier', 'user']);

export const orderTopic = (orderId: string) => `order:${orderId}`;
export const restaurantTopic = (restaurantId: string) => `restaurant:${restaurantId}`;
export const courierTopic = (courierId: string) => `courier:${courierId}`;
export const userTopic = (userId: string) => `user:${userId}`;

/** Parses `kind:<uuid>` or `admin`. Returns null for anything else. */
export function parseTopic(raw: string): Topic | null {
  if (raw === ADMIN_TOPIC) return { kind: 'admin' };
  const separator = raw.indexOf(':');
  if (separator < 0) return null;
  const kind = raw.slice(0, separator);
  const id = raw.slice(separator + 1);
  if (!KINDS_WITH_ID.has(kind) || !UUID.test(id)) return null;
  return { kind, id: id.toLowerCase() } as Topic;
}

/** Writes a parsed topic back in its canonical form (lowercase id). */
export function formatTopic(topic: Topic): string {
  return topic.kind === 'admin' ? ADMIN_TOPIC : `${topic.kind}:${topic.id}`;
}

/** What the projections know about an order, for access checks. */
export interface OrderFacts {
  customerId: string;
  restaurantId: string;
  courierId: string | null;
  /** Owner of the order's restaurant; null when `restaurant.created` has not arrived yet. */
  restaurantOwnerId: string | null;
}

/** Facts gathered for one topic before deciding. Only the relevant one is set. */
export interface TopicFacts {
  order?: OrderFacts | null;
  restaurantOwnerId?: string | null;
}

/** The outcome of an access check, with a reason the client can switch on. */
export type AccessDecision =
  { allowed: true } | { allowed: false; code: 'forbidden' | 'not_found' };

const ALLOW: AccessDecision = { allowed: true };
const FORBIDDEN: AccessDecision = { allowed: false, code: 'forbidden' };
const NOT_FOUND: AccessDecision = { allowed: false, code: 'not_found' };

/**
 * Decides whether a user may listen to a topic.
 * - `order:<id>`: its customer, its restaurant's owner, its assigned courier, or an admin.
 * - `restaurant:<id>`: its owner or an admin.
 * - `courier:<id>` and `user:<id>`: that user or an admin.
 * - `admin`: admins only.
 * Admins may watch an order or restaurant the projections have not seen yet; anyone
 * else gets `not_found` for one this service does not know (yet).
 */
export function canSubscribe(user: AuthUser, topic: Topic, facts: TopicFacts = {}): AccessDecision {
  const isAdmin = user.role === 'admin';
  switch (topic.kind) {
    case 'admin':
      return isAdmin ? ALLOW : FORBIDDEN;
    case 'user':
      return isAdmin || topic.id === user.id ? ALLOW : FORBIDDEN;
    case 'courier':
      return isAdmin || (user.role === 'courier' && topic.id === user.id) ? ALLOW : FORBIDDEN;
    case 'restaurant': {
      if (isAdmin) return ALLOW;
      if (user.role !== 'restaurant') return FORBIDDEN;
      if (!facts.restaurantOwnerId) return NOT_FOUND;
      return facts.restaurantOwnerId === user.id ? ALLOW : FORBIDDEN;
    }
    case 'order': {
      if (isAdmin) return ALLOW;
      const order = facts.order;
      if (!order) return NOT_FOUND;
      const mayWatch =
        (user.role === 'customer' && order.customerId === user.id) ||
        (user.role === 'restaurant' && order.restaurantOwnerId === user.id) ||
        (user.role === 'courier' && order.courierId === user.id);
      return mayWatch ? ALLOW : FORBIDDEN;
    }
  }
}

/**
 * Topics a user joins as soon as the socket opens: customers their own `user:` feed,
 * couriers their `courier:` feed, restaurant owners each restaurant they own, and
 * admins the `admin` feed. Everyone also gets `user:<id>` for personal notices.
 */
export function autoTopics(user: AuthUser, ownedRestaurantIds: readonly string[] = []): string[] {
  const topics = [userTopic(user.id)];
  switch (user.role) {
    case 'courier':
      topics.push(courierTopic(user.id));
      break;
    case 'restaurant':
      topics.push(...ownedRestaurantIds.map(restaurantTopic));
      break;
    case 'admin':
      topics.push(ADMIN_TOPIC);
      break;
    case 'customer':
      break;
  }
  return topics;
}
