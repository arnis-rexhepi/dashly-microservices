// Package store holds every SQL query of the auth service. Each method runs on
// whatever it was created with: the pool, or a transaction from WithTx.
package store

import (
	"context"
	"crypto/ed25519"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// DBTX is the part of pgx that both a pool and a transaction provide.
type DBTX interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// Queries runs the service's SQL.
type Queries struct {
	db DBTX
}

// New creates queries that run on db.
func New(db DBTX) *Queries { return &Queries{db: db} }

// WithTx returns queries that run inside tx.
func (q *Queries) WithTx(tx pgx.Tx) *Queries { return &Queries{db: tx} }

// ErrNotFound means no row matched.
var ErrNotFound = errors.New("not found")

// ErrDuplicate means a unique constraint (such as the email) was violated.
var ErrDuplicate = errors.New("duplicate")

// uniqueViolation is the Postgres error code for a broken unique constraint.
const uniqueViolation = "23505"

// User is a user row. PasswordHash is empty when it was not selected.
type User struct {
	ID           string
	Email        string
	Name         string
	Role         string
	CreatedAt    time.Time
	PasswordHash string
}

// NewUser is a row to insert into users.
type NewUser struct {
	ID           string
	Email        string
	Name         string
	Role         string
	PasswordHash string
}

const userColumns = `id, email, name, role, created_at, password_hash`

func scanUser(row pgx.Row) (User, error) {
	var u User
	err := row.Scan(&u.ID, &u.Email, &u.Name, &u.Role, &u.CreatedAt, &u.PasswordHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return u, ErrNotFound
	}
	return u, err
}

// InsertUser creates a user and returns it, or ErrDuplicate if the email is taken.
func (q *Queries) InsertUser(ctx context.Context, u NewUser) (User, error) {
	rec, err := scanUser(q.db.QueryRow(ctx, `
		INSERT INTO users (id, email, name, role, password_hash)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING `+userColumns,
		u.ID, u.Email, u.Name, u.Role, u.PasswordHash))
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok && pgErr.Code == uniqueViolation {
		return User{}, ErrDuplicate
	}
	return rec, err
}

// InsertUserIfAbsent inserts a user unless the id or email already exists. It
// reports whether a row was actually inserted, so callers only announce new users.
func (q *Queries) InsertUserIfAbsent(ctx context.Context, u NewUser) (bool, error) {
	tag, err := q.db.Exec(ctx, `
		INSERT INTO users (id, email, name, role, password_hash)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT DO NOTHING`,
		u.ID, u.Email, u.Name, u.Role, u.PasswordHash)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// UserByEmail finds a user by normalised email.
func (q *Queries) UserByEmail(ctx context.Context, email string) (User, error) {
	return scanUser(q.db.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE lower(email) = lower($1)`, email))
}

// UserByID finds a user by id.
func (q *Queries) UserByID(ctx context.Context, id string) (User, error) {
	return scanUser(q.db.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE id = $1`, id))
}

// UpdatePasswordHash replaces a user's hash, used to upgrade old cost parameters.
func (q *Queries) UpdatePasswordHash(ctx context.Context, id, hash string) error {
	_, err := q.db.Exec(ctx, `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, id, hash)
	return err
}

// ListUsers returns one page of users, newest first, optionally of one role,
// together with the total number of matching users.
func (q *Queries) ListUsers(ctx context.Context, role string, limit, offset int) ([]User, int, error) {
	var total int
	if err := q.db.QueryRow(ctx,
		`SELECT count(*) FROM users WHERE $1::text = '' OR role = $1`, role).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := q.db.Query(ctx, `
		SELECT id, email, name, role, created_at FROM users
		WHERE $1::text = '' OR role = $1
		ORDER BY created_at DESC, id
		LIMIT $2 OFFSET $3`, role, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	users, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (User, error) {
		var u User
		err := r.Scan(&u.ID, &u.Email, &u.Name, &u.Role, &u.CreatedAt)
		return u, err
	})
	return users, total, err
}

// RecordLoginFailure remembers a failed sign-in for email. The time comes from
// the caller so it uses the same clock as the lockout calculation.
func (q *Queries) RecordLoginFailure(ctx context.Context, email string, at time.Time) error {
	_, err := q.db.Exec(ctx, `INSERT INTO login_failures (email, failed_at) VALUES ($1, $2)`, email, at)
	return err
}

// RecentLoginFailures returns the times of the latest failures for email since
// the given time, newest first, at most limit of them.
func (q *Queries) RecentLoginFailures(ctx context.Context, email string, since time.Time, limit int) ([]time.Time, error) {
	rows, err := q.db.Query(ctx, `
		SELECT failed_at FROM login_failures
		WHERE email = $1 AND failed_at > $2
		ORDER BY failed_at DESC
		LIMIT $3`, email, since, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[time.Time])
}

// ClearLoginFailures forgets failed attempts after a successful sign-in.
func (q *Queries) ClearLoginFailures(ctx context.Context, email string) error {
	_, err := q.db.Exec(ctx, `DELETE FROM login_failures WHERE email = $1`, email)
	return err
}

// RefreshToken is a stored refresh token row.
type RefreshToken struct {
	ID         string
	UserID     string
	FamilyID   string
	ExpiresAt  time.Time
	RevokedAt  *time.Time
	ReplacedBy *string
}

// NewRefreshToken is a refresh token row to insert.
type NewRefreshToken struct {
	ID        string
	UserID    string
	FamilyID  string
	Hash      []byte
	ExpiresAt time.Time
}

// InsertRefreshToken stores a new refresh token hash.
func (q *Queries) InsertRefreshToken(ctx context.Context, t NewRefreshToken) error {
	_, err := q.db.Exec(ctx, `
		INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at)
		VALUES ($1, $2, $3, $4, $5)`,
		t.ID, t.UserID, t.FamilyID, t.Hash, t.ExpiresAt)
	return err
}

// LockRefreshToken loads a token by hash and locks its row until the
// transaction ends, so two refreshes with the same token cannot both rotate it.
func (q *Queries) LockRefreshToken(ctx context.Context, hash []byte) (RefreshToken, error) {
	var t RefreshToken
	err := q.db.QueryRow(ctx, `
		SELECT id, user_id, family_id, expires_at, revoked_at, replaced_by
		FROM refresh_tokens WHERE token_hash = $1
		FOR UPDATE`, hash).
		Scan(&t.ID, &t.UserID, &t.FamilyID, &t.ExpiresAt, &t.RevokedAt, &t.ReplacedBy)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

// MarkRefreshTokenRotated retires a token and points it at its successor.
func (q *Queries) MarkRefreshTokenRotated(ctx context.Context, id, replacedBy string) error {
	_, err := q.db.Exec(ctx,
		`UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1`, id, replacedBy)
	return err
}

// RevokeFamily revokes every still-active token of a family.
func (q *Queries) RevokeFamily(ctx context.Context, familyID string) error {
	_, err := q.db.Exec(ctx,
		`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, familyID)
	return err
}

// DeleteStale removes login failures and refresh tokens that can no longer matter.
func (q *Queries) DeleteStale(ctx context.Context, failureWindow, tokenGrace time.Duration) error {
	if _, err := q.db.Exec(ctx,
		`DELETE FROM login_failures WHERE failed_at < now() - make_interval(secs => $1)`,
		failureWindow.Seconds()); err != nil {
		return err
	}
	// Expired tokens are kept for a while so reuse of a just-expired stolen token
	// is still recognised and logged as reuse rather than as an unknown token.
	_, err := q.db.Exec(ctx,
		`DELETE FROM refresh_tokens WHERE expires_at < now() - make_interval(secs => $1)`,
		tokenGrace.Seconds())
	return err
}

// SigningKeyRow is one stored signing key.
type SigningKeyRow struct {
	ID         string
	PublicKey  ed25519.PublicKey
	PrivateDER []byte
}

// LatestGeneratedKey returns the newest non-retired key that has its private half stored.
func (q *Queries) LatestGeneratedKey(ctx context.Context) (SigningKeyRow, error) {
	var k SigningKeyRow
	var pub []byte
	err := q.db.QueryRow(ctx, `
		SELECT kid, public_key, private_key FROM signing_keys
		WHERE retired_at IS NULL AND private_key IS NOT NULL
		ORDER BY created_at DESC LIMIT 1`).Scan(&k.ID, &pub, &k.PrivateDER)
	if errors.Is(err, pgx.ErrNoRows) {
		return k, ErrNotFound
	}
	k.PublicKey = pub
	return k, err
}

// InsertSigningKey stores a key unless one with the same id exists. privateDER
// may be nil when the private key lives outside the database.
func (q *Queries) InsertSigningKey(ctx context.Context, kid string, pub ed25519.PublicKey, privateDER []byte) error {
	_, err := q.db.Exec(ctx, `
		INSERT INTO signing_keys (kid, public_key, private_key) VALUES ($1, $2, $3)
		ON CONFLICT (kid) DO NOTHING`, kid, []byte(pub), privateDER)
	return err
}

// ActivePublicKeys returns the public half of every key that is not retired.
func (q *Queries) ActivePublicKeys(ctx context.Context) ([]ed25519.PublicKey, error) {
	rows, err := q.db.Query(ctx,
		`SELECT public_key FROM signing_keys WHERE retired_at IS NULL ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	raw, err := pgx.CollectRows(rows, pgx.RowTo[[]byte])
	if err != nil {
		return nil, err
	}
	keys := make([]ed25519.PublicKey, 0, len(raw))
	for _, k := range raw {
		if len(k) == ed25519.PublicKeySize {
			keys = append(keys, k)
		}
	}
	return keys, nil
}

// LockKeyCreation takes a transaction-scoped advisory lock so replicas starting
// at the same time do not each create a different development key.
func (q *Queries) LockKeyCreation(ctx context.Context) error {
	_, err := q.db.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('dashly-auth-signing-key'))`)
	return err
}
