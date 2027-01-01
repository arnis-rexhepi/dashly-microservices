-- +goose Up
CREATE TABLE users (
    id            uuid PRIMARY KEY,
    email         text        NOT NULL,
    name          text        NOT NULL,
    role          text        NOT NULL CHECK (role IN ('customer', 'courier', 'restaurant', 'admin')),
    password_hash text        NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);
-- Emails are stored lower-cased; the index on lower() also guards against rows
-- written by hand with different casing.
CREATE UNIQUE INDEX users_email_key ON users (lower(email));
CREATE INDEX users_created_idx ON users (created_at DESC, id);
CREATE INDEX users_role_created_idx ON users (role, created_at DESC, id);

-- Only the SHA-256 of each refresh token is stored. Tokens of one sign-in share a
-- family_id, so reuse of a rotated token can revoke the whole chain at once.
CREATE TABLE refresh_tokens (
    id          uuid PRIMARY KEY,
    user_id     uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    family_id   uuid        NOT NULL,
    token_hash  bytea       NOT NULL UNIQUE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    revoked_at  timestamptz,
    replaced_by uuid REFERENCES refresh_tokens (id) ON DELETE SET NULL
);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_expires_idx ON refresh_tokens (expires_at);

-- Failed sign-ins per email, kept in the database so the limit holds across replicas.
CREATE TABLE login_failures (
    id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email     text        NOT NULL,
    failed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_email_idx ON login_failures (email, failed_at DESC);
CREATE INDEX login_failures_failed_at_idx ON login_failures (failed_at);

-- Public keys every service may see in the JWKS. private_key is only filled for
-- keys this service generated itself (development); a key given through
-- JWT_PRIVATE_KEY_PEM keeps its private half out of the database.
CREATE TABLE signing_keys (
    kid         text PRIMARY KEY,
    public_key  bytea       NOT NULL,
    private_key bytea,
    created_at  timestamptz NOT NULL DEFAULT now(),
    retired_at  timestamptz
);

-- The outbox table comes from the shared schema in packages/go-kit/outbox, which
-- db.Migrate applies before these migrations.

-- +goose Down
DROP TABLE signing_keys;
DROP TABLE login_failures;
DROP TABLE refresh_tokens;
DROP TABLE users;
