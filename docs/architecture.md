# Dashly architecture

Dashly is a food delivery platform split into seven services that talk through
RabbitMQ events. This document is the contract between them: ports, settings,
HTTP APIs, events, the order saga and the shared conventions.

```
Browser ── Next.js web app ──► API gateway ──► auth · restaurant · order · payment · delivery
                │                    │
                └── WebSocket ───────┴──────► notification
                                              ▲
            every service ── events ──► RabbitMQ (topic exchange dashly.events)
```

## Services

| Service           | Language         | Port                | Database                  | Job                                                                     |
| ----------------- | ---------------- | ------------------- | ------------------------- | ----------------------------------------------------------------------- |
| gateway           | Node.js, Fastify | 8080 (metrics 9091) | – (Redis for rate limits) | Single entry point: checks JWTs, routes, rate limits, admin aggregation |
| auth              | Go               | 8081                | `auth`                    | Accounts, passwords, access and refresh tokens, JWKS                    |
| restaurant        | Node.js, NestJS  | 8082                | `restaurant`              | Restaurants, menus, opening hours, search, the restaurant's order board |
| order             | Go               | 8083                | `orders`                  | Order lifecycle and the saga that coordinates everyone                  |
| payment           | Node.js, Fastify | 8084                | `payment`                 | Stripe (test mode) or the fake provider, refunds                        |
| delivery          | Python, FastAPI  | 8085                | `delivery` (+ Redis)      | Couriers, offers and assignment, live location, ETA                     |
| notification      | Node.js, Fastify | 8086                | `notification`            | WebSocket live updates and emails                                       |
| courier-simulator | Python           | –                   | –                         | Bot couriers that log in through the gateway and drive around Prishtina |

Each service owns its database. No service reads another service's tables; data it
needs from others arrives in events and is kept in a local copy (a _projection_).

## Settings every service reads

| Variable                      | Example                                    | Notes                               |
| ----------------------------- | ------------------------------------------ | ----------------------------------- |
| `PORT`                        | `8083`                                     | HTTP port                           |
| `DATABASE_URL`                | `postgres://orders:…@postgres:5432/orders` | Own database only                   |
| `RABBITMQ_URL`                | `amqp://dashly:dashly-dev@rabbitmq:5672`   |                                     |
| `REDIS_URL`                   | `redis://redis:6379/2`                     | Only gateway, restaurant, delivery  |
| `AUTH_JWKS_URL`               | `http://auth:8081/.well-known/jwks.json`   | Public keys to verify access tokens |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://otel-collector:4318`               | OTLP over HTTP. Unset = tracing off |
| `OTEL_SERVICE_NAME`           | `order`                                    |                                     |
| `LOG_LEVEL`                   | `info`                                     |                                     |

Settings only some services read:

| Variable                                         | Read by           | Notes                                                                            |
| ------------------------------------------------ | ----------------- | -------------------------------------------------------------------------------- |
| `SEED_DEMO_DATA`, `DEMO_USER_PASSWORD`           | auth, restaurant  | Seed `seed/demo-data.json` on first start; auth needs the password to seed       |
| `INTERNAL_SERVICE_TOKEN`                         | order, restaurant | Shared key for `POST /internal/quotes`                                           |
| `RESTAURANT_URL`                                 | order, gateway    | Where the restaurant service answers                                             |
| `PAYMENT_TIMEOUT`, `RESTAURANT_RESPONSE_TIMEOUT` | order             | Saga timers, default `15m` and `5m`                                              |
| `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL`          | auth              | Default `15m` (allowed 1m to 1h) and `720h` (30 days, at least 1h)               |
| `JWT_PRIVATE_KEY_PEM`                            | auth              | Signing key in production; empty in development, where a stored key is generated |
| `COOKIE_SECURE`                                  | auth              | `Secure` flag on the refresh cookie, default `true`                              |

When running a service directly on the host against `docker compose up` infra, use
`localhost` and the host ports from `.env` (Postgres is published on `POSTGRES_PORT`).

## Shared conventions

### HTTP

- JSON everywhere, `camelCase` fields, ISO 8601 UTC timestamps, ids are UUIDs.
- Money is an integer in minor units (cents for EUR: `450` = €4.50) plus a
  `currency` field. Never floats.
- Errors always look like this, with a stable `code` the frontend can switch on:
  ```json
  {
    "error": {
      "code": "validation_failed",
      "message": "Some fields are invalid.",
      "fields": { "items.0.quantity": "must be at least 1" },
      "requestId": "…"
    }
  }
  ```
  Use 400 malformed input, 401 not signed in, 403 wrong role or not your resource,
  402 card declined, 404 not found, 409 state conflict (for example cancelling a
  delivered order), 413 body too large (photos), 422 validation failed, 429 rate
  limited, 503 dependency down.
- Lists are `{ "items": [...], "page": 1, "pageSize": 20, "total": 134 }` when paginated.
- `X-Request-ID` is created by the gateway, passed to every service, put in every
  log line and returned in the response.
- Every service serves `GET /health/live`, `GET /health/ready` (checks its database
  and RabbitMQ, returns 503 when one is down), `GET /metrics` (Prometheus) and
  `GET /openapi.json`. Probes are not logged.
- Public routes are prefixed by their service's domain (`/orders`, `/restaurants`,
  `/auth`...). The gateway forwards `/api/<path>` to the owning service as `/<path>`,
  with one exception: `/api/admin/users` goes to the auth service as `/auth/admin/users`.
  Routes under `/internal/...` are for service-to-service calls and are never routed
  by the gateway.

### Authentication

- The auth service signs **EdDSA (Ed25519)** access tokens, 15 minutes by default (`ACCESS_TOKEN_TTL`), with header
  `kid`. Claims: `sub` (user id), `email`, `name`, `role`
  (`customer | restaurant | courier | admin`), `iss: "dashly-auth"`, `aud: "dashly"`,
  `iat`, `exp`.
- Public keys are served as a JWKS at `GET /.well-known/jwks.json` (`kty: OKP`,
  `crv: Ed25519`).
- The gateway verifies the token before forwarding, **and every service verifies it
  again** with the same JWKS (defence in depth: a service never trusts a header that
  only claims who the user is). Services also check ownership: a customer only sees
  their own orders, a restaurant user only their restaurant, a courier only their
  deliveries; `admin` sees everything.
- Refresh tokens are opaque random strings in an `httpOnly` cookie named
  `dashly_refresh`, `Path=/api/auth`, `SameSite=Lax`, `Secure` in production,
  30 days by default (`REFRESH_TOKEN_TTL`). They are stored hashed and **rotated on every use**; reusing an old one
  revokes the whole family (theft detection).

### Logging, tracing, metrics

- Structured JSON logs to stdout with `service`, `request_id`, `trace_id`, `span_id`.
- OpenTelemetry traces over OTLP/HTTP to the collector, which forwards to Jaeger.
  W3C `traceparent` travels in HTTP headers **and in AMQP message headers**, so one
  trace covers the HTTP request, the outbox publish and every consumer.
- Metric names shared by all languages:
  `http_server_request_duration_seconds{method,route,status}`,
  `dashly_messages_consumed_total{routing_key,outcome}` (outcome = success, duplicate,
  retry, dead_letter, invalid), `dashly_message_handle_duration_seconds{routing_key}`,
  `dashly_messages_published_total{routing_key}`, `dashly_outbox_pending`.
  Services add business metrics with the `dashly_` prefix.

## Messaging

### Topology

- One durable **topic** exchange `dashly.events`. Routing key = `<type>.v<version>`,
  for example `order.created.v1`.
- Each consuming service has one durable **quorum** queue named `<service>.events`
  bound to the keys it needs, plus:
  - `<queue>.retry.1|2|3` — delay queues with TTL 1 s, 5 s, 30 s that dead-letter back
    into `<queue>` through the default exchange. No consumer reads them.
  - `<queue>.dlq` — bound to the direct exchange `dashly.dlx` with key `<queue>`.
- Handling a message: validate the envelope and data against the JSON Schema
  (invalid → straight to DLQ). Run the handler. Success → ack. Failure → re-publish
  a copy to `<queue>.retry.<n+1>` with header `x-retry-count = n+1`, keep
  `x-original-routing-key`, ack the original. After 3 retries, or for a permanent
  error, publish to `dashly.dlx` with `x-last-error` and `x-failed-at`, then ack.
  The admin screen can replay a DLQ back into its queue.
- Prefetch 16. Publisher confirms on. Messages are persistent.

This exact layout is implemented three times: `packages/go-kit/messaging`,
`packages/node-kit/src/messaging` and the delivery service. Keep them identical.

### Envelope

```json
{
  "id": "uuid — unique per message, used to drop duplicates",
  "type": "order.created",
  "version": 1,
  "source": "order",
  "occurredAt": "2026-12-21T12:00:00.000Z",
  "correlationId": "the order id, when there is one",
  "data": {}
}
```

Schemas: `packages/contracts/schemas/events/<type>.v1.json`, one example message per
event in `packages/contracts/examples/`. Additive, optional fields keep the same
version; anything breaking becomes `v2`, published next to `v1` until every
consumer has moved.

### Outbox and inbox

Every service that publishes uses the **transactional outbox**: the event row is
inserted in the same transaction as the business change, and a relay publishes it.
Every consumer is **idempotent** with an inbox table: the message id is inserted in
the same transaction as the handler's changes; if it is already there the message
is a duplicate and is acknowledged without doing anything.

Both tables have the same shape in every service, whatever its language:

- `outbox`: the envelope id, routing key, the whole envelope as JSON, tracing
  headers, when it was created and published, and how many publish attempts failed.
  A partial index covers only the rows still waiting to be published.
- `processed_messages`: the consumer name and message id as the primary key, so a
  second copy of a message fails the insert.

Where each service defines them:

| Service                    | Definition                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| auth, order (Go)           | [`packages/go-kit/outbox/schema`](../packages/go-kit/outbox/schema), applied before each service's own migrations  |
| restaurant, payment (Node) | [`packages/node-kit/src/outbox/schema.ts`](../packages/node-kit/src/outbox/schema.ts), re-exported by each service |
| notification (Node)        | the inbox from the same node-kit file; it has no outbox because it never publishes                                 |
| delivery (Python)          | [`services/delivery/src/delivery/models.py`](../services/delivery/src/delivery/models.py)                          |

The relay selects unpublished rows `ORDER BY created_at LIMIT 100 FOR UPDATE SKIP
LOCKED`, publishes each with confirms, stamps `published_at`, and stops at the first
failure so later events never overtake earlier ones. Delivery is at-least-once.

`delivery.location_updated` is the one exception: it is high-frequency and
disposable, so it is published directly without the outbox.

### Who publishes and who listens

| Message                         | Kind                     | Producer                                                                                                   | Consumers                                   |
| ------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `user.registered`               | event                    | auth                                                                                                       | notification                                |
| `restaurant.created`            | event                    | restaurant                                                                                                 | notification                                |
| `order.created`                 | event                    | order                                                                                                      | payment, notification                       |
| `order.paid`                    | event                    | order                                                                                                      | restaurant, notification                    |
| `order.status_changed`          | event                    | order                                                                                                      | notification                                |
| `order.cancelled`               | event                    | order                                                                                                      | payment, restaurant, delivery, notification |
| `payment.refund_requested`      | command                  | order                                                                                                      | payment                                     |
| `delivery.assignment_requested` | command                  | order                                                                                                      | delivery                                    |
| `payment.succeeded`             | event                    | payment                                                                                                    | order, notification                         |
| `payment.succeeded`             | cancelled, no refund yet | the money arrived after the order was cancelled: `refundStatus = pending`, emit `payment.refund_requested` |
| `payment.refunded`              | event                    | payment                                                                                                    | order, notification                         |
| `restaurant.order_accepted`     | event                    | restaurant                                                                                                 | order, notification                         |
| `restaurant.order_rejected`     | event                    | restaurant                                                                                                 | order, notification                         |
| `restaurant.order_ready`        | event                    | restaurant                                                                                                 | order, delivery, notification               |
| `delivery.courier_offered`      | event                    | delivery                                                                                                   | notification                                |
| `delivery.courier_assigned`     | event                    | delivery                                                                                                   | order, restaurant, notification             |
| `delivery.no_courier_found`     | event                    | delivery                                                                                                   | order, notification                         |
| `delivery.picked_up`            | event                    | delivery                                                                                                   | order, restaurant, notification             |
| `delivery.delivered`            | event                    | delivery                                                                                                   | order, restaurant, notification             |
| `delivery.location_updated`     | event                    | delivery                                                                                                   | notification (live only)                    |

## The order saga

The order service is the **orchestrator**. It owns the order's state machine,
reacts to events and sends commands. It never calls other services' databases.

```
pending_payment ──payment.succeeded──► paid ──restaurant.order_accepted──► preparing
      │                                 │                                    │ ▲
      │ 15 min, no payment              │ rejected / 5 min no answer         │ │ restaurant.order_ready
      ▼                                 ▼                                    ▼ │
  cancelled                     cancelled + refund               ready_for_pickup
                                                                       │
                                        delivery.picked_up ────────────┘ (also allowed from preparing)
                                               ▼
                                          picked_up ──delivery.delivered──► delivered

delivery.no_courier_found while preparing or ready_for_pickup → cancelled + refund
customer cancel: pending_payment → cancelled; paid → cancelled + refund; later → 409
```

| On                          | When status is              | Do                                                                                                                               |
| --------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `POST /orders`              | –                           | Price the order with `POST restaurant/internal/quotes` (never trust client prices), save `pending_payment`, emit `order.created` |
| `payment.succeeded`         | pending_payment             | → `paid`, emit `order.paid` (`respondBy` = now + 5 min)                                                                          |
| `restaurant.order_accepted` | paid                        | → `preparing`, store `readyBy`, emit `delivery.assignment_requested`                                                             |
| `restaurant.order_rejected` | paid                        | → `cancelled` (`restaurant_rejected`), emit `payment.refund_requested` + `order.cancelled`                                       |
| `restaurant.order_ready`    | preparing                   | → `ready_for_pickup`                                                                                                             |
| `delivery.courier_assigned` | preparing, ready_for_pickup | store courier and ETA (status unchanged), emit `order.status_changed`                                                            |
| `delivery.no_courier_found` | preparing, ready_for_pickup | → `cancelled` (`no_courier_found`), refund + `order.cancelled`                                                                   |
| `delivery.picked_up`        | preparing, ready_for_pickup | → `picked_up`                                                                                                                    |
| `delivery.delivered`        | picked_up                   | → `delivered`                                                                                                                    |
| `payment.refunded`          | cancelled                   | `refundStatus = refunded`                                                                                                        |
| timer: payment due passed   | pending_payment             | → `cancelled` (`payment_timeout`), `order.cancelled` (no refund)                                                                 |
| timer: `respondBy` passed   | paid                        | → `cancelled` (`restaurant_timeout`), refund + `order.cancelled`                                                                 |

Every status change also emits `order.status_changed`. A message that does not fit
the current status (for example a late `restaurant.order_accepted` after a timeout
cancelled the order) is logged and acknowledged: the state machine is the single
source of truth and out-of-order messages must not corrupt it.

## HTTP APIs

Paths below are as each service serves them. Through the gateway they are prefixed
with `/api`. "Auth" lists who may call it.

### Auth (`auth`)

| Method & path                       | Auth           | Body → Response                                                                                                                                                                                                            |
| ----------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register`               | public         | `{ email, password (min 10), name, role: customer \| courier \| restaurant }` → `201 Session`, sets refresh cookie. Emits `user.registered`. Taken email → `409 email_taken`                                               |
| `POST /auth/login`                  | public         | `{ email, password }` → `200 Session` + cookie. Wrong credentials → `401 invalid_credentials` (same message for unknown email). After 10 failures for one email in 15 minutes → `429 too_many_attempts` with `Retry-After` |
| `POST /auth/refresh`                | refresh cookie | → `200 Session` with a rotated cookie; reuse of a rotated token → `401` and the family is revoked                                                                                                                          |
| `POST /auth/logout`                 | refresh cookie | → `204`, revokes the token and clears the cookie                                                                                                                                                                           |
| `GET /auth/me`                      | any role       | → `{ user: User }`                                                                                                                                                                                                         |
| `GET /auth/admin/users?role=&page=` | admin          | paginated `User` list                                                                                                                                                                                                      |
| `GET /.well-known/jwks.json`        | internal       | JWKS                                                                                                                                                                                                                       |

`Session = { user: User, accessToken: string, expiresIn: 900 }` (`expiresIn` in seconds, 900 at the default lifetime),
`User = { id, email, name, role, createdAt }`.

### Restaurant (`restaurant`)

| Method & path                                                                  | Auth                               | Notes                                                                                                                                                                    |
| ------------------------------------------------------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /restaurants?q=&cuisine=&openNow=&sort=&lat=&lng=&page=&pageSize=`        | public                             | `sort`: `recommended` (default), `rating`, `delivery_time`, `distance` (needs lat/lng). Full-text search over name, cuisines and dish names                              |
| `GET /restaurants/cuisines`                                                    | public                             | `[{ slug, name, count }]`                                                                                                                                                |
| `GET /restaurants/:slug`                                                       | public                             | `RestaurantDetail` with menu                                                                                                                                             |
| `GET /media/restaurants/:restaurantId/:file`                                   | public                             | uploaded photos as WebP, cached for a year                                                                                                                               |
| `GET /partner/restaurant`                                                      | restaurant                         | the caller's restaurant, 404 if none yet                                                                                                                                 |
| `POST /partner/restaurant`                                                     | restaurant                         | create (one per owner). Emits `restaurant.created`                                                                                                                       |
| `PATCH /partner/restaurant`                                                    | restaurant                         | update profile, hours, fees, `isAcceptingOrders`                                                                                                                         |
| `POST /partner/menu/categories`, `PATCH`/`DELETE /partner/menu/categories/:id` | restaurant                         |                                                                                                                                                                          |
| `POST /partner/menu/items`, `PATCH`/`DELETE /partner/menu/items/:id`           | restaurant                         | `available` toggles sold-out                                                                                                                                             |
| `POST /partner/restaurant/photo`, `DELETE /partner/restaurant/photo`           | restaurant                         | raw JPEG/PNG/WebP body, at most 8 MB, at least 800×450; stored as 16:10 WebP without metadata → `PartnerRestaurant`                                                      |
| `POST /partner/menu/items/:id/photo`, `DELETE /partner/menu/items/:id/photo`   | restaurant                         | same rules, at least 400×400, stored square → `MenuItem`                                                                                                                 |
| `GET /partner/orders?scope=active\|history`                                    | restaurant                         | the restaurant's order board                                                                                                                                             |
| `POST /partner/orders/:orderId/accept`                                         | restaurant                         | `{ prepTimeMinutes }` → emits `restaurant.order_accepted`                                                                                                                |
| `POST /partner/orders/:orderId/reject`                                         | restaurant                         | `{ reason }` → emits `restaurant.order_rejected`                                                                                                                         |
| `POST /partner/orders/:orderId/ready`                                          | restaurant                         | emits `restaurant.order_ready`                                                                                                                                           |
| `GET /admin/restaurants`                                                       | admin                              |                                                                                                                                                                          |
| `POST /internal/quotes`                                                        | internal, needs `X-Internal-Token` | `{ restaurantId, items: [{ menuItemId, quantity }] }` → priced lines; `401` without the key, `404 restaurant_not_found`, `422 restaurant_closed`, `422 item_unavailable` |

`RestaurantSummary = { id, slug, name, description, cuisines: string[], address: Address, priceLevel: 1-3, rating, ratingCount, deliveryFee, minOrder, currency, prepTimeMinutes, coverColor, imageUrl: string|null, isOpen, nextOpensAt: string|null, distanceMeters?: number }`
`RestaurantDetail = RestaurantSummary & { openingHours: [{ day, open, close }], menu: [{ id, name, items: MenuItem[] }] }`
`MenuItem = { id, name, description, price, imageUrl: string|null, available, tags: string[] }`
`RestaurantOrder = { orderId, status: new|preparing|ready|picked_up|delivered|cancelled|rejected, customerName, items, total, currency, deliveryAddress, placedAt, respondBy, readyBy?, courier?: { name, vehicle }, cancellationReason? }`

### Order (`order`)

| Method & path                     | Auth                  | Notes                                                                                                                                                                                                        |
| --------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /orders/quote`              | customer              | same body as create → `{ lines, subtotal, deliveryFee, serviceFee, discount, total, currency }` for the checkout summary                                                                                     |
| `POST /orders`                    | customer              | header `Idempotency-Key` (required, a retried request returns the same order). Body `{ restaurantId, items: [{ menuItemId, quantity (1-50), notes? }], deliveryAddress: Address, promoCode? }` → `201 Order` |
| `GET /orders`                     | customer              | the caller's orders, newest first                                                                                                                                                                            |
| `GET /orders/:id`                 | owner customer, admin | `Order`                                                                                                                                                                                                      |
| `POST /orders/:id/cancel`         | owner customer        | `409 cannot_cancel` once the restaurant accepted                                                                                                                                                             |
| `GET /admin/orders?status=&page=` | admin                 |                                                                                                                                                                                                              |
| `GET /admin/orders/stats`         | admin                 | `{ byStatus, today: { orders, revenue, cancelled, refunded }, currency }`                                                                                                                                    |

Service fee: 5 % of subtotal, at least €0.40, at most €2.00. Promo `WELCOME10`
takes 10 % off the subtotal on a customer's first order.

`POST /orders` errors: `400 idempotency_key_required`, `409 idempotency_key_reused`
(same key, different order), `422 below_minimum_order`, `422 promo_not_applicable`, and
`503 dependency_unavailable` when the restaurant service cannot price the order. A
repeated request with the same key answers `200` with the original order and an
`Idempotent-Replayed: true` header. The price check allows 2 s per attempt, retries,
and stops calling a restaurant service that keeps failing (a circuit breaker) so
checkout fails fast instead of hanging.

`Order = { id, status, customerId, restaurantId, restaurantName, items: [{ menuItemId, name, quantity, unitPrice, lineTotal, notes? }], subtotal, deliveryFee, serviceFee, discount, total, currency, deliveryAddress, pickupAddress, courier: { id, name, vehicle } | null, estimatedDeliveryAt, paymentDueAt, cancellationReason, refundStatus: none|pending|refunded, timeline: [{ step, at }], createdAt, updatedAt }`
Timeline steps: `placed, paid, accepted, courier_assigned, ready, picked_up, delivered, cancelled, refunded`.

### Payment (`payment`)

| Method & path                            | Auth                  | Notes                                                                                                                                                                     |
| ---------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /payments/orders/:orderId`          | owner customer, admin | `{ id, orderId, status, amount, currency, provider: stripe\|fake, clientSecret?, publishableKey? }`. 404 until `order.created` was processed (the client retries briefly) |
| `POST /payments/orders/:orderId/confirm` | owner customer        | fake provider: `{ outcome: success \| decline }`, decline → `402 card_declined`; Stripe: re-reads the PaymentIntent from Stripe and records success                       |
| `POST /payments/webhooks/stripe`         | Stripe signature      | raw body, `STRIPE_WEBHOOK_SECRET`                                                                                                                                         |
| `GET /admin/payments?page=`              | admin                 |                                                                                                                                                                           |

Statuses: `requires_payment, succeeded, refund_pending, refunded, canceled`.

### Delivery (`delivery`)

| Method & path                                              | Auth                       | Notes                                                                                                                            |
| ---------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /courier/me`                                          | courier                    | profile, status (`offline \| available \| busy`), location, current offer, active delivery, today's stats. Created on first call |
| `POST /courier/status`                                     | courier                    | `{ online: boolean, location?: GeoPoint, vehicle? }`                                                                             |
| `POST /courier/location`                                   | courier                    | `{ lat, lng, heading? }` → stored in Redis GEO, published as `delivery.location_updated`                                         |
| `POST /courier/offers/:deliveryId/accept` · `/decline`     | courier (the offered one)  |                                                                                                                                  |
| `POST /courier/deliveries/:deliveryId/pickup` · `/deliver` | courier (the assigned one) | pickup only once the order is ready                                                                                              |
| `GET /courier/deliveries?scope=active\|history`            | courier                    |                                                                                                                                  |
| `GET /deliveries/orders/:orderId`                          | owner customer, admin      | `{ deliveryId, status, courier, courierLocation, pickup, dropoff, etaSeconds, estimatedDeliveryAt }`                             |
| `GET /admin/couriers`                                      | admin                      | every courier with status and last position                                                                                      |

Matching: nearest available courier (Redis `GEOSEARCH`) within 5 km of the pickup
gets an offer for 30 s; declined or expired offers move on to the next nearest. After
5 offers or 3 minutes without a courier, emit `delivery.no_courier_found`. A courier
who sends no position for 60 s drops out of matching, and `delivery.location_updated`
is published at most once per second per courier. Pickup answers `409 food_not_ready`
until the restaurant has marked the order ready.
ETA = straight-line distance × 1.3 (streets are not straight) / vehicle speed (bicycle 15, scooter 25, car 22 km/h in the city),
plus the time until the food is ready while heading to the restaurant.

### Notification (`notification`)

- `GET /ws?token=<accessToken>` — WebSocket. The token is verified on connect; an
  invalid token, or one that expires while the socket is open, closes it with code
  `4401`. One socket can hold at most 50 topics.
  Client → server: `{ "type": "subscribe", "topic": "order:<id>" }`,
  `{ "type": "unsubscribe", "topic": … }`, `{ "type": "ping" }`.
  Server → client: `{ "type": "event", "topic": "order:<id>", "event": { id, type, occurredAt, data } }`,
  `{ "type": "subscribed", "topic" }`, `{ "type": "error", "code", "message" }`, `{ "type": "pong" }`.
- Topics: `order:<orderId>` (its customer, its restaurant's owner, its courier,
  admin), `restaurant:<restaurantId>` (its owner), `courier:<userId>` (that courier),
  `user:<userId>` (that user), `admin` (admins; every event for the live feed, with
  courier positions thinned out per courier). Users are auto-subscribed to
  their own `user:<id>`, `courier:<id>`, `restaurant:<id>` and `admin` topics.
- Each replica consumes events through its own exclusive queue, so every replica can
  push to the sockets it holds. Emails use the shared durable queue so each is sent once.
- Emails: welcome (`user.registered`), order confirmed (`order.paid`), refund
  (`payment.refunded`), delivered (`delivery.delivered`). SMTP to Mailpit in
  development, Resend when `RESEND_API_KEY` is set.

### Gateway (`gateway`)

- Forwards `/api/auth/*`, `/api/restaurants*`, `/api/partner/*`, `/api/media/*`, `/api/orders*`,
  `/api/payments*`, `/api/courier/*`, `/api/deliveries/*`, `/api/admin/*` and the
  WebSocket `/api/ws` to the right service, after verifying the JWT on non-public
  routes. Public: `POST /api/auth/register|login|refresh|logout`,
  `GET /api/restaurants*`, `GET /api/media/*`, `POST /api/payments/webhooks/stripe`,
  `GET /api/health` and `GET /api/docs*`.
- Request bodies are limited to 1 MB, or 8 MB for the two photo upload routes.
- Rate limits in Redis: 300 requests/min per user or IP; 10/min per IP on
  login and register.
- Its own endpoints: `GET /api/admin/system` (health of every service and of
  RabbitMQ, Postgres, Redis), `GET /api/admin/queues` (depth, rates, consumers, DLQs
  from the RabbitMQ management API), `POST /api/admin/queues/:name/replay` (moves a
  DLQ's messages back, at most 100 per call unless a smaller `limit` is sent), `GET /api/admin/metrics` (summary from Prometheus),
  `GET /api/docs` (Swagger UI over every service's `/openapi.json`).
