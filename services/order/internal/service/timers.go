package service

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"dashly/kit/outbox"
	"dashly/order/internal/saga"
	"dashly/order/internal/store"
)

// maxExpiredPerTick bounds one timer round, so a large backlog is worked off
// over several rounds instead of one very long loop.
const maxExpiredPerTick = 200

// deadlines pairs each waiting status with the timer trigger that ends the wait.
var deadlines = []struct {
	status  saga.Status
	trigger saga.Trigger
}{
	{saga.PendingPayment, saga.PaymentDue},
	{saga.Paid, saga.RestaurantDue},
}

// RunTimers cancels overdue orders every interval until ctx is cancelled.
func (s *Service) RunTimers(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if _, err := s.ExpireOverdue(ctx); err != nil && ctx.Err() == nil {
			s.log.WarnContext(ctx, "saga timers failed, will retry", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// ExpireOverdue cancels every order whose payment or restaurant deadline has
// passed and returns how many it cancelled.
func (s *Service) ExpireOverdue(ctx context.Context) (int, error) {
	total := 0
	for _, dl := range deadlines {
		for total < maxExpiredPerTick {
			found, err := s.expireOne(ctx, dl.status, dl.trigger)
			if err != nil {
				return total, err
			}
			if !found {
				break
			}
			total++
		}
	}
	return total, nil
}

// expireOne cancels the oldest overdue order in status, in its own transaction,
// so one bad order cannot block the others.
func (s *Service) expireOne(ctx context.Context, status saga.Status, trigger saga.Trigger) (bool, error) {
	var done *committed
	err := outbox.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		at := s.clock()
		o, err := store.LockNextOverdue(ctx, tx, status, at)
		if err != nil {
			return err
		}
		d, ok := saga.Decide(o.State(), trigger)
		if !ok {
			return nil
		}
		if err := s.commit(ctx, tx, &o, d, at); err != nil {
			return err
		}
		done = &committed{order: o, decision: d, at: at}
		return nil
	})
	if errors.Is(err, store.ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	s.report(ctx, done)
	return done != nil, nil
}
