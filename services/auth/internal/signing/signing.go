// Package signing decides which key signs access tokens and which public keys
// the JWKS endpoint advertises.
package signing

import (
	"context"
	"crypto/ed25519"
	"errors"
	"fmt"
	"log/slog"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"dashly/kit/auth"
	"dashly/kit/outbox"

	"dashly/auth/internal/store"
	"dashly/auth/internal/tokens"
)

// LoadActiveKey returns the key that signs new tokens.
//
// In production the key comes from JWT_PRIVATE_KEY_PEM (a Kubernetes secret, for
// example) and only its public half is written to the database, so it shows up
// in the JWKS next to older keys that may still verify recent tokens.
// In development, with no key given, the newest generated key in the database is
// used, or a new one is created and stored, so every replica signs with the same key.
func LoadActiveKey(ctx context.Context, pool *pgxpool.Pool, pemKey string, log *slog.Logger) (tokens.SigningKey, error) {
	q := store.New(pool)
	if pemKey != "" {
		key, err := tokens.ParsePrivateKeyPEM(pemKey)
		if err != nil {
			return tokens.SigningKey{}, err
		}
		if err := q.InsertSigningKey(ctx, key.ID, key.Public, nil); err != nil {
			return tokens.SigningKey{}, fmt.Errorf("publish signing key: %w", err)
		}
		log.Info("signing access tokens with the configured key", "kid", key.ID)
		return key, nil
	}

	var key tokens.SigningKey
	err := outbox.InTx(ctx, pool, func(tx pgx.Tx) error {
		qtx := q.WithTx(tx)
		if err := qtx.LockKeyCreation(ctx); err != nil {
			return err
		}
		row, err := qtx.LatestGeneratedKey(ctx)
		if err == nil {
			key, err = tokens.ParsePrivateKeyDER(row.PrivateDER)
			return err
		}
		if !errors.Is(err, store.ErrNotFound) {
			return err
		}
		if key, err = tokens.GenerateKey(); err != nil {
			return err
		}
		der, err := key.MarshalPrivateKeyDER()
		if err != nil {
			return err
		}
		return qtx.InsertSigningKey(ctx, key.ID, key.Public, der)
	})
	if err != nil {
		return tokens.SigningKey{}, fmt.Errorf("load development signing key: %w", err)
	}
	log.Warn("JWT_PRIVATE_KEY_PEM is not set; using a signing key stored in the database. Set it in production.",
		"kid", key.ID)
	return key, nil
}

// KeySet serves the public keys for the JWKS endpoint.
type KeySet struct {
	q      *store.Queries
	active tokens.SigningKey
}

// NewKeySet creates a key set backed by the signing_keys table.
func NewKeySet(pool *pgxpool.Pool, active tokens.SigningKey) *KeySet {
	return &KeySet{q: store.New(pool), active: active}
}

// JWKS lists every non-retired public key. Old keys stay listed after a
// rotation so tokens they signed keep verifying until they expire; an operator
// retires a key by setting signing_keys.retired_at.
func (k *KeySet) JWKS(ctx context.Context) (auth.JWKS, error) {
	keys, err := k.q.ActivePublicKeys(ctx)
	if err != nil {
		return auth.JWKS{}, err
	}
	// The active key is always listed, even if someone retired it by mistake,
	// because tokens being issued right now are signed with it.
	return tokens.BuildJWKS(append([]ed25519.PublicKey{k.active.Public}, keys...)), nil
}
