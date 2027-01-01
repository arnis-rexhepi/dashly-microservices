// Package service holds the order use cases: checkout, cancelling, queries, and
// the saga orchestrator that reacts to other services' events and to timers.
package service

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"dashly/kit/outbox"
	"dashly/order/internal/domain"
	"dashly/order/internal/ordermetrics"
	"dashly/order/internal/restaurant"
	"dashly/order/internal/saga"
	"dashly/order/internal/store"
)

// Errors the API turns into status codes.
var (
	ErrNotFound             = errors.New("order not found")
	ErrCannotCancel         = errors.New("the order can no longer be cancelled")
	ErrIdempotencyKeyReused = errors.New("the idempotency key was already used for a different order")
)

// Quoter prices items at the restaurant; restaurant.Client implements it.
type Quoter interface {
	Quote(ctx context.Context, req restaurant.QuoteRequest) (restaurant.Quote, error)
}

// Config holds the saga deadlines.
type Config struct {
	// PaymentTimeout is how long a customer has to pay.
	PaymentTimeout time.Duration
	// RestaurantResponseTimeout is how long a restaurant has to accept a paid order.
	RestaurantResponseTimeout time.Duration
}

// Service runs the order use cases.
type Service struct {
	pool   *pgxpool.Pool
	outbox *outbox.Writer
	quotes Quoter
	cfg    Config
	log    *slog.Logger
	now    func() time.Time
}

// New creates the service.
func New(pool *pgxpool.Pool, writer *outbox.Writer, quotes Quoter, cfg Config, log *slog.Logger) *Service {
	return &Service{pool: pool, outbox: writer, quotes: quotes, cfg: cfg, log: log, now: time.Now}
}

// SetClock replaces the clock, so tests can move time forward to fire the timers.
func (s *Service) SetClock(now func() time.Time) { s.now = now }

// clock returns the current time, truncated to what Postgres stores.
func (s *Service) clock() time.Time { return s.now().UTC().Truncate(time.Microsecond) }

// commit records a saga decision on a locked order: it saves the order and
// queues every resulting message in the same transaction, so the new status and
// the messages that announce it are stored together or not at all.
func (s *Service) commit(ctx context.Context, tx pgx.Tx, o *domain.Order, d saga.Decision, at time.Time) error {
	o.Apply(d, at)
	if err := store.UpdateOrder(ctx, tx, o); err != nil {
		return err
	}
	for _, ev := range eventsFor(o, d, at) {
		if err := s.outbox.Enqueue(ctx, tx, ev); err != nil {
			return err
		}
	}
	return nil
}

// committed is a decision to report once its transaction has committed, so
// metrics and logs never count work that was rolled back.
type committed struct {
	order    domain.Order
	decision saga.Decision
	at       time.Time
}

func (s *Service) report(ctx context.Context, c *committed) {
	if c == nil {
		return
	}
	ordermetrics.RecordDecision(c.decision, c.order.CreatedAt, c.at)
	s.log.InfoContext(ctx, "order updated",
		"order_id", c.order.ID, "trigger", c.decision.Trigger,
		"from", c.decision.From, "to", c.decision.To, "refund_status", c.decision.RefundStatus)
}
