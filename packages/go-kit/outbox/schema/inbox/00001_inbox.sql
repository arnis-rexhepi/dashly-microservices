-- +goose Up
-- Messages each consumer already handled, so a redelivery is ignored.
-- IF NOT EXISTS because this file runs on every start.
CREATE TABLE IF NOT EXISTS processed_messages (
    consumer     text        NOT NULL,
    message_id   uuid        NOT NULL,
    processed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (consumer, message_id)
);
