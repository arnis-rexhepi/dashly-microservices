"""Couriers, deliveries, early order signals, and the outbox and inbox tables.

Revision ID: 0001
Revises:
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Creates every table of the delivery service."""
    op.execute("""
        CREATE TABLE couriers (
            user_id      uuid PRIMARY KEY,
            name         text        NOT NULL,
            vehicle      text        NOT NULL DEFAULT 'bicycle',
            status       text        NOT NULL DEFAULT 'offline',
            last_lat     double precision,
            last_lng     double precision,
            last_heading double precision,
            last_seen_at timestamptz,
            created_at   timestamptz NOT NULL DEFAULT now(),
            updated_at   timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT couriers_vehicle_check CHECK (vehicle IN ('bicycle', 'scooter', 'car')),
            CONSTRAINT couriers_status_check CHECK (status IN ('offline', 'available', 'busy'))
        )
    """)

    op.execute("""
        CREATE TABLE deliveries (
            id                    uuid PRIMARY KEY,
            order_id              uuid        NOT NULL,
            customer_id           uuid        NOT NULL,
            restaurant_id         uuid        NOT NULL,
            restaurant_name       text        NOT NULL,
            pickup_line           text        NOT NULL,
            pickup_notes          text,
            pickup_lat            double precision NOT NULL,
            pickup_lng            double precision NOT NULL,
            dropoff_line          text        NOT NULL,
            dropoff_notes         text,
            dropoff_lat           double precision NOT NULL,
            dropoff_lng           double precision NOT NULL,
            ready_by              timestamptz NOT NULL,
            food_ready            boolean     NOT NULL DEFAULT false,
            status                text        NOT NULL DEFAULT 'searching',
            courier_id            uuid REFERENCES couriers (user_id),
            offered_courier_id    uuid,
            offer_expires_at      timestamptz,
            offer_distance_m      integer,
            declined_courier_ids  uuid[]      NOT NULL DEFAULT '{}',
            expired_courier_ids   uuid[]      NOT NULL DEFAULT '{}',
            offers_made           integer     NOT NULL DEFAULT 0,
            search_started_at     timestamptz NOT NULL,
            assigned_at           timestamptz,
            picked_up_at          timestamptz,
            delivered_at          timestamptz,
            closed_at             timestamptz,
            estimated_delivery_at timestamptz,
            created_at            timestamptz NOT NULL DEFAULT now(),
            updated_at            timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT deliveries_order_id_key UNIQUE (order_id),
            CONSTRAINT deliveries_status_check CHECK (status IN
                ('searching', 'offered', 'assigned', 'picked_up', 'delivered', 'failed', 'cancelled'))
        )
    """)
    # A courier can hold at most one active delivery and one open offer; the database
    # enforces it so two racing requests can never break the rule.
    op.execute("""
        CREATE UNIQUE INDEX deliveries_one_active_per_courier_idx ON deliveries (courier_id)
        WHERE status IN ('assigned', 'picked_up')
    """)
    op.execute("""
        CREATE UNIQUE INDEX deliveries_one_offer_per_courier_idx ON deliveries (offered_courier_id)
        WHERE status = 'offered'
    """)
    op.execute("""
        CREATE INDEX deliveries_searching_idx ON deliveries (search_started_at)
        WHERE status IN ('searching', 'offered')
    """)
    op.execute("CREATE INDEX deliveries_courier_history_idx ON deliveries (courier_id, delivered_at)")
    op.execute("CREATE INDEX deliveries_customer_id_idx ON deliveries (customer_id)")

    op.execute("""
        CREATE TABLE pending_order_signals (
            order_id   uuid PRIMARY KEY,
            food_ready boolean     NOT NULL DEFAULT false,
            cancelled  boolean     NOT NULL DEFAULT false,
            updated_at timestamptz NOT NULL DEFAULT now()
        )
    """)

    # Same outbox and inbox tables as every other service (docs/architecture.md).
    op.execute("""
        CREATE TABLE outbox (
            id           uuid PRIMARY KEY,
            routing_key  text        NOT NULL,
            payload      jsonb       NOT NULL,
            headers      jsonb       NOT NULL DEFAULT '{}',
            created_at   timestamptz NOT NULL DEFAULT now(),
            published_at timestamptz,
            attempts     int         NOT NULL DEFAULT 0,
            last_error   text
        )
    """)
    op.execute("CREATE INDEX outbox_unpublished_idx ON outbox (created_at) WHERE published_at IS NULL")
    op.execute("""
        CREATE TABLE processed_messages (
            consumer     text        NOT NULL,
            message_id   uuid        NOT NULL,
            processed_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (consumer, message_id)
        )
    """)


def downgrade() -> None:
    """Drops every table of the delivery service."""
    for table in ("processed_messages", "outbox", "pending_order_signals", "deliveries", "couriers"):
        op.execute(f"DROP TABLE IF EXISTS {table}")
