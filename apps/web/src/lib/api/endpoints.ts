import { request } from './browser';
import { toList } from './client';
import type {
  AdminCourier,
  AdminMetrics,
  CategoryInput,
  CourierDelivery,
  CourierLocationInput,
  CourierMe,
  CourierStatusInput,
  Cuisine,
  MenuCategory,
  MenuItem,
  MenuItemInput,
  Order,
  OrderDelivery,
  OrderInput,
  OrderStats,
  OrderStatus,
  Paginated,
  PartnerRestaurant,
  Payment,
  QueueInfo,
  Quote,
  ReplayResult,
  RestaurantDetail,
  RestaurantInput,
  RestaurantOrder,
  RestaurantPatch,
  RestaurantQuery,
  RestaurantSummary,
  SystemHealth,
} from './types';

type ListResponse<T> = T[] | { items: T[] };

/** Restaurant browsing, open to everyone. */
export const restaurantsApi = {
  list: (query: RestaurantQuery, signal?: AbortSignal) =>
    request<Paginated<RestaurantSummary>>('/restaurants', {
      auth: false,
      signal,
      query: { ...query, openNow: query.openNow ? 'true' : undefined },
    }),
  cuisines: () => request<Cuisine[]>('/restaurants/cuisines', { auth: false }),
  bySlug: (slug: string) =>
    request<RestaurantDetail>(`/restaurants/${encodeURIComponent(slug)}`, { auth: false }),
};

/** The customer's orders. */
export const ordersApi = {
  quote: (input: OrderInput, signal?: AbortSignal) =>
    request<Quote>('/orders/quote', { method: 'POST', body: input, signal }),
  /** The idempotency key makes a retried request return the same order instead of a second one. */
  create: (input: OrderInput, idempotencyKey: string) =>
    request<Order>('/orders', {
      method: 'POST',
      body: input,
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  list: async () => toList(await request<ListResponse<Order>>('/orders')),
  get: (id: string) => request<Order>(`/orders/${id}`),
  cancel: (id: string) => request<Order>(`/orders/${id}/cancel`, { method: 'POST', body: {} }),
};

export const paymentsApi = {
  forOrder: (orderId: string) => request<Payment>(`/payments/orders/${orderId}`),
  confirm: (orderId: string, body: { outcome?: 'success' | 'decline' } = {}) =>
    request<Payment>(`/payments/orders/${orderId}/confirm`, { method: 'POST', body }),
};

export const deliveriesApi = {
  forOrder: (orderId: string) => request<OrderDelivery>(`/deliveries/orders/${orderId}`),
};

/** The restaurant partner's own restaurant, menu and order board. */
export const partnerApi = {
  restaurant: () => request<PartnerRestaurant>('/partner/restaurant'),
  create: (input: RestaurantInput) =>
    request<PartnerRestaurant>('/partner/restaurant', { method: 'POST', body: input }),
  update: (patch: RestaurantPatch) =>
    request<PartnerRestaurant>('/partner/restaurant', { method: 'PATCH', body: patch }),

  createCategory: (input: CategoryInput) =>
    request<MenuCategory>('/partner/menu/categories', { method: 'POST', body: input }),
  updateCategory: (id: string, input: CategoryInput) =>
    request<MenuCategory>(`/partner/menu/categories/${id}`, { method: 'PATCH', body: input }),
  deleteCategory: (id: string) =>
    request<void>(`/partner/menu/categories/${id}`, { method: 'DELETE' }),

  createItem: (input: MenuItemInput) =>
    request<MenuItem>('/partner/menu/items', { method: 'POST', body: input }),
  updateItem: (id: string, input: Partial<MenuItemInput>) =>
    request<MenuItem>(`/partner/menu/items/${id}`, { method: 'PATCH', body: input }),
  deleteItem: (id: string) => request<void>(`/partner/menu/items/${id}`, { method: 'DELETE' }),
  /** Uploads the restaurant's cover photo; the server checks, resizes and stores it. */
  uploadCover: (photo: Blob) =>
    request<PartnerRestaurant>('/partner/restaurant/photo', { method: 'POST', body: photo }),
  removeCover: () => request<PartnerRestaurant>('/partner/restaurant/photo', { method: 'DELETE' }),
  /** Uploads a dish photo for one menu item. */
  uploadItemPhoto: (id: string, photo: Blob) =>
    request<MenuItem>(`/partner/menu/items/${id}/photo`, { method: 'POST', body: photo }),
  removeItemPhoto: (id: string) =>
    request<MenuItem>(`/partner/menu/items/${id}/photo`, { method: 'DELETE' }),

  orders: async (scope: 'active' | 'history') =>
    toList(await request<ListResponse<RestaurantOrder>>('/partner/orders', { query: { scope } })),
  accept: (orderId: string, prepTimeMinutes: number) =>
    request<RestaurantOrder>(`/partner/orders/${orderId}/accept`, {
      method: 'POST',
      body: { prepTimeMinutes },
    }),
  reject: (orderId: string, reason: string) =>
    request<RestaurantOrder>(`/partner/orders/${orderId}/reject`, {
      method: 'POST',
      body: { reason },
    }),
  ready: (orderId: string) =>
    request<RestaurantOrder>(`/partner/orders/${orderId}/ready`, { method: 'POST', body: {} }),
};

/** The courier's status, offers and deliveries. */
export const courierApi = {
  me: () => request<CourierMe>('/courier/me'),
  setStatus: (input: CourierStatusInput) =>
    request<CourierMe>('/courier/status', { method: 'POST', body: input }),
  sendLocation: (input: CourierLocationInput) =>
    request<void>('/courier/location', { method: 'POST', body: input }),
  acceptOffer: (deliveryId: string) =>
    request<CourierDelivery>(`/courier/offers/${deliveryId}/accept`, { method: 'POST', body: {} }),
  declineOffer: (deliveryId: string) =>
    request<void>(`/courier/offers/${deliveryId}/decline`, { method: 'POST', body: {} }),
  pickUp: (deliveryId: string) =>
    request<CourierDelivery>(`/courier/deliveries/${deliveryId}/pickup`, {
      method: 'POST',
      body: {},
    }),
  deliver: (deliveryId: string) =>
    request<CourierDelivery>(`/courier/deliveries/${deliveryId}/deliver`, {
      method: 'POST',
      body: {},
    }),
  deliveries: async (scope: 'active' | 'history') =>
    toList(
      await request<ListResponse<CourierDelivery>>('/courier/deliveries', { query: { scope } }),
    ),
};

/** Operations console. */
export const adminApi = {
  system: () => request<SystemHealth>('/admin/system'),
  metrics: () => request<AdminMetrics>('/admin/metrics'),
  couriers: async () => toList(await request<ListResponse<AdminCourier>>('/admin/couriers')),
  orders: (query: { status?: OrderStatus; page?: number }) =>
    request<Paginated<Order>>('/admin/orders', { query }),
  orderStats: () => request<OrderStats>('/admin/orders/stats'),
  queues: async () => toList(await request<ListResponse<QueueInfo>>('/admin/queues')),
  replay: (queueName: string) =>
    request<ReplayResult>(`/admin/queues/${encodeURIComponent(queueName)}/replay`, {
      method: 'POST',
      body: {},
    }),
};
