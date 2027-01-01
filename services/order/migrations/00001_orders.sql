-- +goose Up
CREATE TABLE orders (
    id                    uuid PRIMARY KEY,
    customer_id           uuid        NOT NULL,
    -- Captured from the token at checkout so the restaurant sees who ordered.
    customer_name         text        NOT NULL,
    restaurant_id         uuid        NOT NULL,
    restaurant_name       text        NOT NULL,
    status                text        NOT NULL CHECK (status IN (
        'pending_payment', 'paid', 'preparing', 'ready_for_pickup', 'picked_up', 'delivered', 'cancelled')),
    -- Lines are a snapshot of the menu at checkout and are never queried on their own.
    items                 jsonb       NOT NULL,
    subtotal              bigint      NOT NULL CHECK (subtotal >= 0),
    delivery_fee          bigint      NOT NULL CHECK (delivery_fee >= 0),
    service_fee           bigint      NOT NULL CHECK (service_fee >= 0),
    discount              bigint      NOT NULL CHECK (discount >= 0),
    total                 bigint      NOT NULL CHECK (total >= 0),
    currency              text        NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
    promo_code            text,
    delivery_address      jsonb       NOT NULL,
    pickup_address        jsonb       NOT NULL,
    courier_id            uuid,
    courier_name          text,
    courier_vehicle       text,
    estimated_delivery_at timestamptz,
    payment_due_at        timestamptz NOT NULL,
    respond_by            timestamptz,
    ready_by              timestamptz,
    cancellation_reason   text,
    refund_status         text        NOT NULL DEFAULT 'none' CHECK (refund_status IN ('none', 'pending', 'refunded')),
    timeline              jsonb       NOT NULL DEFAULT '[]',
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now()
);

-- "My orders", newest first.
CREATE INDEX orders_customer_created_idx ON orders (customer_id, created_at DESC);
-- Admin list filtered by status.
CREATE INDEX orders_status_created_idx ON orders (status, created_at DESC);
-- The saga timers only look at orders still waiting, so partial indexes stay tiny.
CREATE INDEX orders_payment_due_idx ON orders (payment_due_at) WHERE status = 'pending_payment';
CREATE INDEX orders_respond_by_idx ON orders (respond_by) WHERE status = 'paid';

-- A retried checkout with the same key returns the first order instead of a second one.
CREATE TABLE idempotency_keys (
    customer_id  uuid        NOT NULL,
    key          text        NOT NULL,
    request_hash text        NOT NULL,
    order_id     uuid        NOT NULL REFERENCES orders (id),
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (customer_id, key)
);

-- +goose Down
DROP TABLE idempotency_keys;
DROP TABLE orders;
