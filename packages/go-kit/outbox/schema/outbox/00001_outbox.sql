-- +goose Up
-- Events waiting to be published, written in the same transaction as the change
-- that caused them. IF NOT EXISTS because this file runs on every start.
CREATE TABLE IF NOT EXISTS outbox (
    id           uuid PRIMARY KEY,
    routing_key  text        NOT NULL,
    payload      jsonb       NOT NULL,
    headers      jsonb       NOT NULL DEFAULT '{}',
    created_at   timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    attempts     int         NOT NULL DEFAULT 0,
    last_error   text
);
CREATE INDEX IF NOT EXISTS outbox_unpublished_idx ON outbox (created_at) WHERE published_at IS NULL;
