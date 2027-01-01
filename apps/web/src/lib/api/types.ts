/**
 * Shapes of every API the web app talks to, as described in docs/architecture.md.
 * Keep them in this one file so a contract change is a single edit.
 *
 * Money is always an integer in minor units (cents) plus a `currency` code.
 * Timestamps are ISO 8601 strings in UTC.
 */

export type Role = 'customer' | 'restaurant' | 'courier' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
}

export interface Session {
  user: User;
  accessToken: string;
  /** Lifetime of the access token in seconds. */
  expiresIn: number;
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface Address {
  line: string;
  location: GeoPoint;
  notes?: string;
}

/* ------------------------------------------------------------------ restaurants */

export type RestaurantSort = 'recommended' | 'rating' | 'delivery_time' | 'distance';

export interface RestaurantQuery {
  q?: string;
  cuisine?: string;
  openNow?: boolean;
  sort?: RestaurantSort;
  lat?: number;
  lng?: number;
  page?: number;
  pageSize?: number;
}

export interface RestaurantSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  cuisines: string[];
  address: Address;
  priceLevel: 1 | 2 | 3;
  rating: number;
  ratingCount: number;
  deliveryFee: number;
  minOrder: number;
  currency: string;
  prepTimeMinutes: number;
  coverColor: string;
  imageUrl: string | null;
  isOpen: boolean;
  nextOpensAt: string | null;
  distanceMeters?: number;
}

export interface OpeningHours {
  /** 0 = Sunday … 6 = Saturday, Prishtina local time. */
  day: number;
  /** "10:00". A close earlier than open means the kitchen closes after midnight. */
  open: string;
  close: string;
}

export type MenuTag = 'vegetarian' | 'vegan' | 'spicy' | 'popular' | (string & {});

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string | null;
  available: boolean;
  tags: MenuTag[];
}

export interface MenuCategory {
  id: string;
  name: string;
  items: MenuItem[];
}

export interface RestaurantDetail extends RestaurantSummary {
  openingHours: OpeningHours[];
  menu: MenuCategory[];
}

export interface Cuisine {
  slug: string;
  name: string;
  count: number;
}

/** The partner's own restaurant, which also carries the "accepting orders" switch. */
export interface PartnerRestaurant extends RestaurantDetail {
  isAcceptingOrders: boolean;
}

export interface RestaurantInput {
  name: string;
  description: string;
  cuisines: string[];
  address: Address;
  priceLevel: 1 | 2 | 3;
  deliveryFee: number;
  minOrder: number;
  prepTimeMinutes: number;
  coverColor: string;
  openingHours: OpeningHours[];
}

export type RestaurantPatch = Partial<RestaurantInput> & { isAcceptingOrders?: boolean };

export interface CategoryInput {
  name: string;
}

export interface MenuItemInput {
  categoryId: string;
  name: string;
  description: string;
  price: number;
  tags: string[];
  available: boolean;
}

export type RestaurantOrderStatus =
  'new' | 'preparing' | 'ready' | 'picked_up' | 'delivered' | 'cancelled' | 'rejected';

export interface RestaurantOrderItem {
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice?: number;
  notes?: string;
}

export interface RestaurantOrder {
  orderId: string;
  status: RestaurantOrderStatus;
  customerName: string;
  items: RestaurantOrderItem[];
  total: number;
  currency: string;
  deliveryAddress: Address;
  placedAt: string;
  respondBy: string;
  readyBy?: string;
  courier?: { name: string; vehicle: Vehicle };
  cancellationReason?: string;
}

/* ----------------------------------------------------------------------- orders */

export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'preparing'
  | 'ready_for_pickup'
  | 'picked_up'
  | 'delivered'
  | 'cancelled';

export type CancellationReason =
  | 'payment_timeout'
  | 'customer_cancelled'
  | 'restaurant_rejected'
  | 'restaurant_timeout'
  | 'no_courier_found';

export type TimelineStep =
  | 'placed'
  | 'paid'
  | 'accepted'
  | 'courier_assigned'
  | 'ready'
  | 'picked_up'
  | 'delivered'
  | 'cancelled'
  | 'refunded';

export type Vehicle = 'bicycle' | 'scooter' | 'car';

export interface OrderLine {
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  notes?: string;
}

export interface Order {
  id: string;
  status: OrderStatus;
  customerId: string;
  restaurantId: string;
  restaurantName: string;
  items: OrderLine[];
  subtotal: number;
  deliveryFee: number;
  serviceFee: number;
  discount: number;
  total: number;
  currency: string;
  deliveryAddress: Address;
  pickupAddress: Address;
  courier: { id: string; name: string; vehicle: Vehicle } | null;
  estimatedDeliveryAt: string | null;
  paymentDueAt: string | null;
  cancellationReason: CancellationReason | null;
  refundStatus: 'none' | 'pending' | 'refunded';
  timeline: { step: TimelineStep; at: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderItemInput {
  menuItemId: string;
  quantity: number;
  notes?: string;
}

export interface OrderInput {
  restaurantId: string;
  items: OrderItemInput[];
  deliveryAddress: Address;
  promoCode?: string;
}

export interface Quote {
  lines: OrderLine[];
  subtotal: number;
  deliveryFee: number;
  serviceFee: number;
  discount: number;
  total: number;
  currency: string;
}

export interface OrderStats {
  byStatus: Partial<Record<OrderStatus, number>>;
  today: { orders: number; revenue: number; cancelled: number; refunded: number };
  currency: string;
}

/* --------------------------------------------------------------------- payments */

export type PaymentStatus =
  'requires_payment' | 'succeeded' | 'refund_pending' | 'refunded' | 'canceled';

export interface Payment {
  id: string;
  orderId: string;
  status: PaymentStatus;
  amount: number;
  currency: string;
  provider: 'stripe' | 'fake';
  clientSecret?: string;
  publishableKey?: string;
}

/* ------------------------------------------------------------------- deliveries */

export type DeliveryStatus = 'offered' | 'assigned' | 'picked_up' | 'delivered' | 'cancelled';

export interface CourierPosition extends GeoPoint {
  heading?: number;
}

export interface OrderDelivery {
  deliveryId: string;
  status: DeliveryStatus | (string & {});
  courier: { id: string; name: string; vehicle: Vehicle } | null;
  courierLocation: CourierPosition | null;
  pickup: Address;
  dropoff: Address;
  etaSeconds: number | null;
  estimatedDeliveryAt: string | null;
}

/* Shapes of the delivery service's courier endpoints (services/delivery/src/delivery/api/schemas.py). */

export type CourierStatus = 'offline' | 'available' | 'busy';

export interface CourierOffer {
  deliveryId: string;
  orderId: string;
  restaurantName: string;
  pickup: Address;
  dropoff: Address;
  /** From the courier to the restaurant when the offer was made. */
  distanceMeters: number;
  readyBy: string;
  expiresAt: string;
}

export interface CourierDelivery {
  id: string;
  orderId: string;
  status: DeliveryStatus | (string & {});
  restaurantName: string;
  pickup: Address;
  dropoff: Address;
  readyBy: string;
  /** True once the kitchen marked the food ready, which unlocks "Picked up". */
  foodReady: boolean;
  assignedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  estimatedDeliveryAt: string | null;
  etaSeconds: number | null;
}

export interface CourierToday {
  completed: number;
  distanceMeters: number;
}

export interface CourierMe {
  id: string;
  name: string;
  vehicle: Vehicle;
  status: CourierStatus;
  location: CourierPosition | null;
  lastSeenAt: string | null;
  offer: CourierOffer | null;
  activeDelivery: CourierDelivery | null;
  today: CourierToday;
}

export interface CourierStatusInput {
  online: boolean;
  location?: GeoPoint;
  vehicle?: Vehicle;
}

export interface CourierLocationInput {
  lat: number;
  lng: number;
  heading?: number;
}

/* ------------------------------------------------------------------------ admin */

export interface AdminCourier {
  id: string;
  name: string;
  vehicle: Vehicle;
  status: CourierStatus;
  location: CourierPosition | null;
  lastSeenAt: string | null;
  activeDeliveryId: string | null;
}

export type HealthStatus = 'up' | 'down' | 'degraded';

export interface ServiceHealth {
  name: string;
  status: HealthStatus;
  latencyMs: number | null;
  version?: string | null;
  /** Each dependency the service checked (database, rabbitmq…) and how it went. */
  checks?: Record<string, unknown> | null;
}

export type InfrastructureName = 'postgres' | 'rabbitmq' | 'redis';

export interface InfrastructureHealth {
  status: HealthStatus | 'unknown';
  /** Services whose readiness checks reported this status. */
  reportedBy: string[];
}

export interface SystemHealth {
  services: ServiceHealth[];
  infrastructure: Partial<Record<InfrastructureName, InfrastructureHealth>>;
  checkedAt: string;
}

/** Per-service numbers the gateway reads from Prometheus. Null when Prometheus has no data. */
export interface ServiceMetrics {
  name: string;
  requestsPerSecond: number | null;
  p95LatencyMs: number | null;
  /** Share of requests that failed, from 0 to 1. */
  errorRate: number | null;
  outboxPending: number | null;
}

export interface AdminMetrics {
  services: ServiceMetrics[];
  ordersLastHour: number | null;
  compensationsLastHour: { total: number | null; byReason: Record<string, number> | null } | null;
  dlqDepth: number | null;
  outboxBacklog: number | null;
  generatedAt: string;
}

export type QueueKind = 'main' | 'retry' | 'dlq' | 'live';

export interface QueueInfo {
  name: string;
  kind: QueueKind;
  messagesReady: number;
  messagesUnacked: number;
  consumers: number;
  publishRate: number | null;
  deliverRate: number | null;
}

export interface ReplayResult {
  moved: number;
}

/* -------------------------------------------------------------------- websocket */

export interface LiveEvent<TData = Record<string, unknown>> {
  id: string;
  type: string;
  occurredAt: string;
  data: TData;
}

export type ServerMessage =
  | { type: 'event'; topic: string; event: LiveEvent }
  | { type: 'subscribed'; topic: string }
  | { type: 'error'; code: string; message: string }
  | { type: 'pong' };

export type ClientMessage =
  { type: 'subscribe'; topic: string } | { type: 'unsubscribe'; topic: string } | { type: 'ping' };

export interface LocationUpdatedData {
  courierId: string;
  orderId?: string;
  deliveryId?: string;
  location: GeoPoint;
  heading?: number;
  etaSeconds?: number;
  recordedAt: string;
}
