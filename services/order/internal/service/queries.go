package service

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"dashly/kit/outbox"
	"dashly/order/internal/domain"
	"dashly/order/internal/saga"
	"dashly/order/internal/store"
)

// GetOrder returns one order. Callers check who may see it.
func (s *Service) GetOrder(ctx context.Context, id string) (domain.Order, error) {
	o, err := store.GetOrder(ctx, s.pool, id)
	if errors.Is(err, store.ErrNotFound) {
		return domain.Order{}, ErrNotFound
	}
	return o, err
}

// ListOrders returns a page of orders, newest first.
func (s *Service) ListOrders(ctx context.Context, f store.ListFilter) (store.Page, error) {
	return store.ListOrders(ctx, s.pool, f)
}

// Stats summarises orders for the admin dashboard.
func (s *Service) Stats(ctx context.Context) (store.Stats, error) {
	return store.OrderStats(ctx, s.pool)
}

// CancelOrder cancels the customer's own order while the restaurant has not
// accepted it yet. A paid order is refunded through the saga.
func (s *Service) CancelOrder(ctx context.Context, customerID, orderID string) (domain.Order, error) {
	var order domain.Order
	var done *committed
	err := outbox.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		o, err := store.LockOrder(ctx, tx, orderID)
		if errors.Is(err, store.ErrNotFound) || (err == nil && o.CustomerID != customerID) {
			// Someone else's order looks exactly like a missing one, so ids cannot be probed.
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		d, ok := saga.Decide(o.State(), saga.CustomerCancel)
		if !ok {
			return ErrCannotCancel
		}
		at := s.clock()
		if err := s.commit(ctx, tx, &o, d, at); err != nil {
			return err
		}
		order, done = o, &committed{order: o, decision: d, at: at}
		return nil
	})
	if err != nil {
		return domain.Order{}, err
	}
	s.report(ctx, done)
	return order, nil
}
