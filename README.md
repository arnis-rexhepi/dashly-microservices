# Dashly

A food delivery platform for Prishtina, built as **seven event-driven microservices** in Go,
Node.js and Python. Customers order, restaurants accept and cook, couriers deliver, and everyone
watches it happen live, including the courier moving on the map.

The point of the project is the system design behind that flow: services that own their data,
a saga that keeps them consistent without a shared database, messages that are never lost or
handled twice, and tracing that follows one order through every service.

**Live demo:** the whole platform runs locally with one command, or in a GitHub Codespace
with a public link for a live demo (see [Live demo in a Codespace](#live-demo-in-a-codespace)).

**Demo video (66 seconds):** a customer orders and pays, the kitchen accepts it, a courier takes it
across Prishtina on the live map, and the operations view shows every event as it happens.

https://github.com/user-attachments/assets/d538ce1b-8fc8-4c27-bfe2-e92aabfed0e8

| Browse restaurants                                   | Live order tracking                                |
| ---------------------------------------------------- | -------------------------------------------------- |
| ![Restaurant list](docs/screenshots/home.jpg)        | ![Order tracking](docs/screenshots/tracking.jpg)   |
| **Kitchen board**                                    | **Courier app**                                    |
| ![Kitchen board](docs/screenshots/partner-board.jpg) | ![Courier app](docs/screenshots/courier.jpg)       |
| **Operations console**                               | **One order traced across services (Jaeger)**      |
| ![Operations console](docs/screenshots/admin.jpg)    | ![Jaeger trace](docs/screenshots/jaeger-trace.jpg) |

## What you can do

- **Customers** browse and search Prishtina restaurants by cuisine, fill a bag from one kitchen,
  use a promo code (`WELCOME10` takes 10% off the food), pay by card and follow the courier on a
  live map. An order can be cancelled until the kitchen accepts it, and email confirms the order,
  the delivery and any refund.
- **Restaurants** get new orders on a live board with a chime, accept them with a prep time or
  reject them, mark them ready and pause new orders when busy. They edit the menu, switch dishes
  off when they run out, upload photos and set their opening hours.
- **Couriers** go online, get offers from nearby orders with 30 seconds to answer, pick up once
  the food is ready and mark the delivery done at the door.
- **Operations** sees the health of every service and its infrastructure, key numbers, the live
  event feed, every courier on a map, all orders and refunds, and replays failed messages.

## Run it locally

You need Docker. Everything else (databases, broker, observability tools, demo data, simulated
couriers) starts with it.

```bash
make up
```

That is `docker compose up --build -d` with a default `.env`. Then open:

| What                     | Where                                        |
| ------------------------ | -------------------------------------------- |
| Web app                  | http://localhost:3000                        |
| API docs (every service) | http://localhost:8080/api/docs               |
| Grafana dashboards       | http://localhost:3001 (`GRAFANA_PORT`)       |
| Jaeger traces            | http://localhost:16686                       |
| RabbitMQ                 | http://localhost:15672 (dashly / dashly-dev) |
| Emails (Mailpit)         | http://localhost:8025                        |

Demo accounts (password `dashly-demo-2026`, also one click away on the sign-in page):

| Role       | Email                                                                          |
| ---------- | ------------------------------------------------------------------------------ |
| Customer   | `customer@dashly.test`                                                         |
| Restaurant | `qebaptore-te-sheshi@partners.dashly.test` (any `<slug>@partners.dashly.test`) |
| Courier    | `courier11@dashly.test` (couriers 1–8 are driven by the simulator)             |
| Admin      | `admin@dashly.test`                                                            |

Eight simulated couriers drive around Prishtina and take orders on their own, so you can place an
order as the customer, accept it as the restaurant and watch a courier deliver it.

Ports already taken on your machine? Every host port can be moved in `.env`: `WEB_PORT`,
`GATEWAY_PORT`, `GRAFANA_PORT`, `POSTGRES_PORT`, `REDIS_PORT` and the other `*_PORT` settings.
The infrastructure tools listen on localhost only.

```bash
make test-e2e    # the whole order flow against the running platform
make test-chaos  # stops the payment service mid-order and checks the platform recovers
make check       # lint, type checks, unit tests and builds of every service
make k8s-up      # the same platform on a local Kubernetes cluster (kind), web on :8300
```

Payments use a built-in fake card provider unless Stripe test keys are set in `.env`
(`STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`); live keys are refused.

### Live demo in a Codespace

A GitHub Codespace runs the same Docker Compose setup in GitHub's cloud, so the platform can be
shown live without a server. It needs nothing installed on your computer.

1. On the repository page, open **Code → Codespaces → Create codespace on main**. The first start
   builds every image and takes several minutes; `.devcontainer/start.sh` prints the address when
   the platform is up.
2. Share the address of port 3000. The script makes ports 3000 (web app) and 8080 (gateway) public;
   if it could not, right-click them in the **Ports** tab and choose **Port Visibility → Public**.
   Grafana and the other tools stay private to you. Visitors first see GitHub's one-time warning
   about opening someone's Codespace, and click **Continue**.
3. Stop the Codespace after the demo; the link stops working with it. A Codespace also stops by
   itself after 30 minutes without activity in its editor.

A Codespace has no API keys, so payments use the built-in test provider and emails land in
Mailpit. It uses a 4-core machine, so the free monthly Codespaces allowance covers about 30
hours; delete the Codespace when you no longer need it, because a stopped one still uses storage.

## Architecture

```mermaid
flowchart LR
    browser([Browser]) -->|HTTPS| web[Web app<br/>Next.js]
    web -->|/api| gw[API gateway<br/>Fastify]
    browser -. WebSocket .-> gw
    sim([Courier simulator<br/>Python]) --> gw

    gw --> auth[Auth<br/>Go]
    gw --> rest[Restaurant<br/>NestJS]
    gw --> ord[Order + saga<br/>Go]
    gw --> pay[Payment<br/>Fastify]
    gw --> del[Delivery<br/>FastAPI]
    gw -. WebSocket .-> notif[Notification<br/>Fastify]
    ord -->|price the cart| rest

    subgraph bus [RabbitMQ: topic exchange dashly.events]
      direction LR
      q[(one queue per service<br/>+ retry queues + DLQ)]
    end
    auth & rest & ord & pay & del <--> q
    q --> notif

    auth --- db1[(auth db)]
    rest --- db2[(restaurant db)]
    ord --- db3[(orders db)]
    pay --- db4[(payment db)]
    del --- db5[(delivery db)]
    notif --- db6[(notification db)]
    rest --- redis[(Redis)]
    del --- redis
    gw --- redis
    pay -. test mode .- stripe([Stripe])
    notif -. SMTP / Resend .- mail([Email])
```

| Service                               | Language         | Owns                                                                           |
| ------------------------------------- | ---------------- | ------------------------------------------------------------------------------ |
| [gateway](services/gateway)           | Node.js, Fastify | Routing, JWT checks at the edge, rate limits, WebSocket proxy, admin endpoints |
| [auth](services/auth)                 | Go               | Accounts, argon2id passwords, EdDSA JWTs, JWKS, rotating refresh tokens        |
| [restaurant](services/restaurant)     | Node.js, NestJS  | Restaurants, menus, opening hours, search, the kitchen order board             |
| [order](services/order)               | Go               | The order lifecycle and the saga that coordinates everyone else                |
| [payment](services/payment)           | Node.js, Fastify | Payments and refunds (Stripe test mode or a fake provider)                     |
| [delivery](services/delivery)         | Python, FastAPI  | Courier matching, live positions (Redis GEO), ETAs, the courier simulator      |
| [notification](services/notification) | Node.js, Fastify | Live updates over WebSockets, transactional emails                             |
| [web](apps/web)                       | Next.js          | One app with customer, restaurant, courier and admin areas                     |

Every service has its own database and login; no service reads another's tables. They talk
through events on RabbitMQ, plus one synchronous call: the order service asks the restaurant
service to price a cart, because it must never trust prices sent by the browser.

The full contract (endpoints, error shape, events, saga transitions) is in
[docs/architecture.md](docs/architecture.md), and the main choices with their reasons in
[docs/decisions.md](docs/decisions.md). Events are versioned JSON Schemas in
[packages/contracts](packages/contracts) and described in [asyncapi.yaml](asyncapi.yaml).

### An order, end to end

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant O as Order (saga)
    participant P as Payment
    participant R as Restaurant
    participant D as Delivery
    actor K as Courier

    C->>O: POST /orders (Idempotency-Key)
    O->>R: price the cart (HTTP)
    O-->>P: order.created
    C->>P: pay
    P-->>O: payment.succeeded
    O-->>R: order.paid
    R-->>O: restaurant.order_accepted
    O-->>D: delivery.assignment_requested
    D-->>K: delivery.courier_offered (nearest courier, 30 s)
    K->>D: accept
    D-->>O: delivery.courier_assigned
    R-->>O: restaurant.order_ready
    K->>D: pick up, then deliver
    D-->>O: delivery.picked_up, delivery.delivered

    Note over O,P: If the restaurant rejects, nobody answers in time,<br/>or no courier is found: O sends payment.refund_requested
```

Every event also reaches the notification service, which pushes it to the browsers watching
that order and sends the emails.

## Interesting problems I solved

**Keeping seven databases consistent without distributed transactions.** The order service
runs an _orchestrated saga_: one table-driven state machine ([`saga.go`](services/order/internal/saga/saga.go))
decides, for every incoming event and current status, the next status and which events or
commands to send. Compensations are explicit: a rejected order, a restaurant that does not answer
within 5 minutes or no courier within 3 minutes all end in `payment.refund_requested`. Messages
that do not fit the current status (a late "accepted" after a timeout) are logged and ignored, so
they can never corrupt an order. A payment that lands on an order cancelled a second earlier is
refunded automatically. Every row of the saga table has its own test.

**Never losing an event, never handling one twice.** Services do not publish directly after a
database write: a crash between the two would lose the event, or publish one for a change that
rolled back. They write the event to an **outbox** table in the same transaction, and a relay
publishes it with publisher confirms (`FOR UPDATE SKIP LOCKED`, so several replicas can relay
safely, and it stops at the first failure so events stay in order). Delivery is therefore
at-least-once, so every consumer records the message id in an **inbox** table in the same
transaction as its own changes; a redelivered message is recognised and dropped.

**An event published before anyone listens.** At startup the auth and restaurant services
announce the seeded users and restaurants. A topic exchange silently drops a message when no
queue is bound yet, so whether the notification service knew about them depended on which
container started first. The fix sits in the shared messaging code of all three languages:
publishes are `mandatory`, a message the broker returns counts as a failed publish, and the
outbox simply tries again a moment later. Events can be late, never lost.

**Failures that heal themselves.** A failing handler does not block its queue or retry in a
tight loop: the message moves to a delay queue (1 s, 5 s, 30 s, using TTL and dead-lettering),
then back. After three attempts, or for an error that retrying cannot fix, it lands in a
**dead-letter queue**, raises a Prometheus alert and can be replayed from the admin console.
The same topology is implemented in Go, TypeScript and Python and tested against a real broker.
`make test-chaos` stops the payment service in the middle of an order; the order is still
accepted, and payment catches up from its queue when it comes back.

**Following one request across services and a message broker.** The gateway gives every request
an `X-Request-ID` that every service logs. OpenTelemetry traces go further: the trace context is
stored with each outbox row and sent as an AMQP header, so a single trace shows the gateway, the
order service, its call to the restaurant service, the outbox publish and the payment and
notification consumers that react to it, even though they run seconds apart.

**Real-time updates at scale.** Each notification replica consumes events through its own
exclusive queue bound to every event in the contracts, so whichever replica holds a browser's
WebSocket receives the event. It lists the event keys instead of binding `#`: with a catch-all
binding no publish would ever count as unroutable, and the guarantee above would silently stop
working. Emails go through a shared durable queue instead, so each is sent once. Topic access
is checked on subscribe (a customer can watch only their own orders, a courier only theirs).
Courier positions skip the outbox entirely: they are frequent and disposable, so the delivery
service throttles them to one per second per courier and publishes them directly.

**Sessions that survive a stolen token.** Access tokens are short-lived EdDSA JWTs that every
service verifies locally against the auth service's public keys (JWKS). Refresh tokens rotate on
every use; presenting an already-used one revokes the whole session, because it means two parties
hold it. The web app refreshes through a single request shared by all callers and browser tabs, so
legitimate use never trips that alarm.

**Matching couriers.** The delivery service keeps live courier positions in a Redis GEO set,
offers each order to the nearest free courier within 5 km for 30 seconds, moves on after a decline
or timeout, and gives up after five offers or three minutes, which triggers the refund in the
saga. The dispatcher locks rows with `SKIP LOCKED`, so it can run on several replicas.

**Talking to a slow payment provider without holding locks.** Creating, cancelling or refunding
a payment means a network call to the provider, which can take seconds. Doing that inside a
database transaction would hold a row lock the whole time and block every other message about the
same order. The payment service instead reads the payment, calls the provider, then opens a short
transaction that locks the row and checks the status is still the one it planned for
([`service.ts`](services/payment/src/payments/service.ts)). If another message changed it in the
meantime, the transaction rolls back (inbox entry included, so the message is not marked as
handled) and the work is planned again. Creating a payment and refunding one carry idempotency
keys, and cancelling twice just reads back the real state, so trying again never charges or
refunds twice.

**Photo uploads that can't be abused.** Restaurants upload cover and dish photos from the
partner pages. The restaurant service never stores a file as it was sent: it checks the file's
signature bytes before any image decoder sees it, lets [sharp](https://sharp.pixelplumbing.com)
confirm the real format, refuses decompression bombs with a pixel limit, then turns the photo
upright, crops it to a fixed shape and re-encodes it as WebP
([`photo-rules.ts`](services/restaurant/src/media/photo-rules.ts)). Re-encoding drops EXIF data,
including the GPS location phones write into photos, and anything hidden after the image data.
Stored names are random UUIDs checked against one exact pattern, so a crafted path can never reach
the disk, and the files are served with a one-year immutable cache. Only the two upload routes
accept bodies up to 8 MiB, at the web proxy, the gateway and the service; every other route keeps
the 1 MiB limit. Storage sits behind a small interface, so moving from a disk volume to S3 is one
new class.

**Kubernetes.** [`infra/k8s`](infra/k8s) is a Kustomize base with a local kind overlay: liveness,
readiness and startup probes on every service, resource limits, secrets from a `secretGenerator`,
a network policy, and a HorizontalPodAutoscaler plus PodDisruptionBudget for the order service,
which is safe to scale because its consumers share one queue and its timers and relay use
`SKIP LOCKED`. The config files are shared with Docker Compose, so the two never drift. The
autoscaler reads CPU from metrics-server, which kind does not include;
[`infra/k8s/README.md`](infra/k8s/README.md) explains how to add it.

## Tech stack

| Area            | Choice                                                                                                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web             | Next.js (App Router), React, Tailwind CSS with a custom design system (Figtree, tomato red and near-black), Radix UI, TanStack Query, Leaflet with OpenStreetMap tiles (any tile provider via `MAP_TILE_URL`) |
| Services        | Go (net/http, pgx), Node.js (Fastify, NestJS, Drizzle ORM, sharp for photos), Python (FastAPI, SQLAlchemy, Alembic)                                                                                           |
| Messaging       | RabbitMQ (topic exchange, quorum queues, delay queues, dead-letter queues)                                                                                                                                    |
| Data            | PostgreSQL (one database per service), Redis (rate limits, cache, courier positions)                                                                                                                          |
| Auth            | EdDSA JWTs, JWKS, argon2id, rotating refresh tokens in httpOnly cookies                                                                                                                                       |
| Payments, email | Stripe (test mode), Resend; Mailpit in development                                                                                                                                                            |
| Contracts       | JSON Schema for events (validated in all three languages), AsyncAPI, OpenAPI per service                                                                                                                      |
| Observability   | OpenTelemetry, Jaeger, Prometheus (with alerts), Grafana, structured JSON logs with request ids                                                                                                               |
| Delivery        | Docker, Docker Compose, Kubernetes (Kustomize, kind), GitHub Actions                                                                                                                                          |
| Tests           | Vitest, Go `testing`, pytest; contract tests, integration tests against real Postgres and RabbitMQ, an end-to-end test and a chaos test                                                                       |

## Repository layout

```
apps/web               Next.js app (customer, restaurant, courier, admin)
services/<name>        one folder per service, each with its own Dockerfile or the shared one
packages/contracts     event JSON Schemas, examples, generated types (TypeScript and Go)
packages/go-kit        shared Go code: HTTP, auth, messaging, outbox, telemetry
packages/node-kit      the same for the Node services
infra/                 Postgres, RabbitMQ, OpenTelemetry, Prometheus, Grafana and Kubernetes config
infra/env              settings shared by Docker Compose and Kubernetes
.devcontainer/         the GitHub Codespace for live demos
seed/                  demo data for Prishtina
tests/e2e              end-to-end and chaos tests through the public API
docs/architecture.md   the contract every service follows
docs/decisions.md      the main technical and design choices, and why
.github/               the CI workflow and its shared setup step
```

Demo food photos come from [Pexels](https://www.pexels.com) under the Pexels License; each one is
credited in [`apps/web/public/images/CREDITS.md`](apps/web/public/images/CREDITS.md).

## CI

[GitHub Actions](.github/workflows/ci.yml) runs lint, type checks, unit and integration tests and
builds per language, only for the parts of the repo that changed, with Postgres, RabbitMQ and Redis
as service containers. It builds every Docker image and finishes with the end-to-end test against
the full Docker Compose stack.

## License

[MIT](LICENSE)
