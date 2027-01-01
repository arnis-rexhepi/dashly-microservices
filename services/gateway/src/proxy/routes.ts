import type { ServiceName } from '../config.js';

/** One public path prefix and the upstream service path it forwards to. */
export interface ProxyRoute {
  /** Path on the gateway, for example `/api/orders`. */
  prefix: string;
  service: ServiceName;
  /** Path on the upstream service that replaces the prefix, for example `/orders`. */
  target: string;
  /** Also forward WebSocket upgrades. */
  websocket?: boolean;
}

/**
 * Every path the gateway forwards, in one place.
 *
 * Each target starts with the service's own public domain (`/orders`, `/auth`...),
 * so a request can never reach an upstream's `/internal/*`, `/metrics` or
 * `/health/*` endpoints. The proxy also rejects `..` segments that would climb out
 * of the target.
 */
export const PROXY_ROUTES: readonly ProxyRoute[] = [
  { prefix: '/api/auth', service: 'auth', target: '/auth' },
  { prefix: '/api/restaurants', service: 'restaurant', target: '/restaurants' },
  { prefix: '/api/partner', service: 'restaurant', target: '/partner' },
  { prefix: '/api/media', service: 'restaurant', target: '/media' },
  { prefix: '/api/orders', service: 'order', target: '/orders' },
  { prefix: '/api/payments', service: 'payment', target: '/payments' },
  { prefix: '/api/courier', service: 'delivery', target: '/courier' },
  { prefix: '/api/deliveries', service: 'delivery', target: '/deliveries' },
  { prefix: '/api/admin/orders', service: 'order', target: '/admin/orders' },
  { prefix: '/api/admin/payments', service: 'payment', target: '/admin/payments' },
  { prefix: '/api/admin/restaurants', service: 'restaurant', target: '/admin/restaurants' },
  { prefix: '/api/admin/couriers', service: 'delivery', target: '/admin/couriers' },
  { prefix: '/api/admin/users', service: 'auth', target: '/auth/admin/users' },
  { prefix: '/api/ws', service: 'notification', target: '/ws', websocket: true },
];
