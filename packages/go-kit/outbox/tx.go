package outbox

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"dashly/kit/messaging"
)

// InTx runs fn in a transaction and commits only if fn succeeds.
func InTx(ctx context.Context, pool *pgxpool.Pool, fn func(tx pgx.Tx) error) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// HandleOnce runs fn in a transaction unless this consumer already processed the
// message, in which case it returns messaging.ErrDuplicate.
func HandleOnce(ctx context.Context, pool *pgxpool.Pool, consumer string, msg messaging.Message, fn func(tx pgx.Tx) error) error {
	errSeen := errors.New("seen")
	err := InTx(ctx, pool, func(tx pgx.Tx) error {
		first, err := ProcessOnce(ctx, tx, consumer, msg.Envelope.ID)
		if err != nil {
			return err
		}
		if !first {
			return errSeen
		}
		return fn(tx)
	})
	if errors.Is(err, errSeen) {
		return messaging.ErrDuplicate
	}
	return err
}
