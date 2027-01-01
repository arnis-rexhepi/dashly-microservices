// Package store reads and writes orders with plain SQL. Every function takes a
// DB, which is either the pool or a transaction, so callers decide what runs
// atomically.
package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"dashly/order/internal/domain"
	"dashly/order/internal/saga"
)

// DB is what both *pgxpool.Pool and pgx.Tx offer.
type DB interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// ErrNotFound means no order matched.
var ErrNotFound = errors.New("order not found")

const orderColumns = `id, customer_id, customer_name, restaurant_id, restaurant_name, status, items,
	subtotal, delivery_fee, service_fee, discount, total, currency, promo_code,
	delivery_address, pickup_address, courier_id, courier_name, courier_vehicle,
	estimated_delivery_at, payment_due_at, respond_by, ready_by,
	cancellation_reason, refund_status, timeline, created_at, updated_at`

// InsertOrder saves a new order.
func InsertOrder(ctx context.Context, db DB, o *domain.Order) error {
	courierID, courierName, courierVehicle := courierColumns(o.Courier)
	_, err := db.Exec(ctx, `INSERT INTO orders (`+orderColumns+`)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
		        $20, $21, $22, $23, $24, $25, $26, $27, $28)`,
		o.ID, o.CustomerID, o.CustomerName, o.RestaurantID, o.RestaurantName, o.Status, o.Items,
		o.Subtotal, o.DeliveryFee, o.ServiceFee, o.Discount, o.Total, o.Currency, nullable(o.PromoCode),
		o.DeliveryAddress, o.PickupAddress, courierID, courierName, courierVehicle,
		o.EstimatedDeliveryAt, o.PaymentDueAt, o.RespondBy, o.ReadyBy,
		nullable(string(o.CancellationReason)), o.RefundStatus, o.Timeline, o.CreatedAt, o.UpdatedAt)
	return err
}

// UpdateOrder saves everything the saga may change on an order.
func UpdateOrder(ctx context.Context, db DB, o *domain.Order) error {
	courierID, courierName, courierVehicle := courierColumns(o.Courier)
	tag, err := db.Exec(ctx, `UPDATE orders SET
			status = $2, courier_id = $3, courier_name = $4, courier_vehicle = $5,
			estimated_delivery_at = $6, respond_by = $7, ready_by = $8,
			cancellation_reason = $9, refund_status = $10, timeline = $11, updated_at = $12
		WHERE id = $1`,
		o.ID, o.Status, courierID, courierName, courierVehicle,
		o.EstimatedDeliveryAt, o.RespondBy, o.ReadyBy,
		nullable(string(o.CancellationReason)), o.RefundStatus, o.Timeline, o.UpdatedAt)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrNotFound
	}
	return nil
}

// GetOrder loads one order.
func GetOrder(ctx context.Context, db DB, id string) (domain.Order, error) {
	return one(db.Query(ctx, `SELECT `+orderColumns+` FROM orders WHERE id = $1`, id))
}

// LockOrder loads an order and locks its row until the transaction ends, so two
// messages about the same order are applied one after the other, never both at once.
func LockOrder(ctx context.Context, tx pgx.Tx, id string) (domain.Order, error) {
	return one(tx.Query(ctx, `SELECT `+orderColumns+` FROM orders WHERE id = $1 FOR UPDATE`, id))
}

// LockNextOverdue locks one order in status whose deadline has passed.
// SKIP LOCKED lets several replicas run the timers together: each picks a
// different order instead of waiting for, or double-handling, the same one.
func LockNextOverdue(ctx context.Context, tx pgx.Tx, status saga.Status, now time.Time) (domain.Order, error) {
	var deadline string
	switch status {
	case saga.PendingPayment:
		deadline = "payment_due_at"
	case saga.Paid:
		deadline = "respond_by"
	default:
		return domain.Order{}, fmt.Errorf("status %s has no deadline", status)
	}
	return one(tx.Query(ctx, `SELECT `+orderColumns+` FROM orders
		WHERE status = $1 AND `+deadline+` <= $2
		ORDER BY `+deadline+`
		LIMIT 1
		FOR UPDATE SKIP LOCKED`, status, now))
}

// LockCustomer serialises one customer's checkouts until the transaction ends.
// Two tabs placing orders at once would otherwise both see "first order" and
// both get the welcome discount, or both miss each other's idempotency key.
func LockCustomer(ctx context.Context, tx pgx.Tx, customerID string) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, "order-checkout:"+customerID)
	return err
}

// IsFirstOrder reports whether the customer has no order that was not cancelled.
func IsFirstOrder(ctx context.Context, db DB, customerID string) (bool, error) {
	var exists bool
	err := db.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM orders WHERE customer_id = $1 AND status <> 'cancelled')`,
		customerID).Scan(&exists)
	return !exists, err
}

type scannedOrder struct {
	o              domain.Order
	promoCode      *string
	courierID      *string
	courierName    *string
	courierVehicle *string
	reason         *string
}

func scanOrder(row pgx.CollectableRow) (domain.Order, error) {
	var s scannedOrder
	o := &s.o
	err := row.Scan(&o.ID, &o.CustomerID, &o.CustomerName, &o.RestaurantID, &o.RestaurantName, &o.Status, &o.Items,
		&o.Subtotal, &o.DeliveryFee, &o.ServiceFee, &o.Discount, &o.Total, &o.Currency, &s.promoCode,
		&o.DeliveryAddress, &o.PickupAddress, &s.courierID, &s.courierName, &s.courierVehicle,
		&o.EstimatedDeliveryAt, &o.PaymentDueAt, &o.RespondBy, &o.ReadyBy,
		&s.reason, &o.RefundStatus, &o.Timeline, &o.CreatedAt, &o.UpdatedAt)
	if err != nil {
		return domain.Order{}, err
	}
	o.PromoCode = deref(s.promoCode)
	o.CancellationReason = saga.Reason(deref(s.reason))
	if s.courierID != nil {
		o.Courier = &domain.Courier{ID: *s.courierID, Name: deref(s.courierName), Vehicle: deref(s.courierVehicle)}
	}
	return *o, nil
}

func one(rows pgx.Rows, err error) (domain.Order, error) {
	if err != nil {
		return domain.Order{}, err
	}
	o, err := pgx.CollectExactlyOneRow(rows, scanOrder)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Order{}, ErrNotFound
	}
	return o, err
}

func courierColumns(c *domain.Courier) (id, name, vehicle *string) {
	if c == nil {
		return nil, nil, nil
	}
	return &c.ID, nullable(c.Name), nullable(c.Vehicle)
}

func nullable(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
