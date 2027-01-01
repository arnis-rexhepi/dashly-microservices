package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"dashly/order/internal/domain"
	"dashly/order/internal/saga"
)

// IdempotencyRecord is a checkout key the customer already used.
type IdempotencyRecord struct {
	RequestHash string
	OrderID     string
}

// FindIdempotencyKey looks up a key; found is false when it was never used.
func FindIdempotencyKey(ctx context.Context, db DB, customerID, key string) (rec IdempotencyRecord, found bool, err error) {
	err = db.QueryRow(ctx,
		`SELECT request_hash, order_id FROM idempotency_keys WHERE customer_id = $1 AND key = $2`,
		customerID, key).Scan(&rec.RequestHash, &rec.OrderID)
	if errors.Is(err, pgx.ErrNoRows) {
		return IdempotencyRecord{}, false, nil
	}
	return rec, err == nil, err
}

// SaveIdempotencyKey remembers which order a key created.
func SaveIdempotencyKey(ctx context.Context, db DB, customerID, key, requestHash, orderID string) error {
	_, err := db.Exec(ctx,
		`INSERT INTO idempotency_keys (customer_id, key, request_hash, order_id) VALUES ($1, $2, $3, $4)`,
		customerID, key, requestHash, orderID)
	return err
}

// Page is one page of orders plus the total number of matches.
type Page struct {
	Orders []domain.Order
	Total  int
}

// ListFilter narrows the order list. Empty fields mean "any".
type ListFilter struct {
	CustomerID string
	Status     saga.Status
	Page       int
	PageSize   int
}

// ListOrders returns orders newest first.
func ListOrders(ctx context.Context, db DB, f ListFilter) (Page, error) {
	// NULL parameters mean "no filter"; the casts tell Postgres their types.
	const where = `WHERE ($1::uuid IS NULL OR customer_id = $1) AND ($2::text IS NULL OR status = $2)`
	customer, status := nullable(f.CustomerID), nullable(string(f.Status))
	var page Page
	if err := db.QueryRow(ctx, `SELECT count(*) FROM orders `+where, customer, status).Scan(&page.Total); err != nil {
		return Page{}, err
	}
	rows, err := db.Query(ctx, `SELECT `+orderColumns+` FROM orders `+where+`
		ORDER BY created_at DESC, id DESC
		LIMIT $3 OFFSET $4`,
		customer, status, f.PageSize, (f.Page-1)*f.PageSize)
	if err != nil {
		return Page{}, err
	}
	page.Orders, err = pgx.CollectRows(rows, scanOrder)
	return page, err
}

// Stats is the admin dashboard summary.
type Stats struct {
	ByStatus map[saga.Status]int
	Today    TodayStats
}

// TodayStats covers orders placed since midnight in Prishtina.
type TodayStats struct {
	Orders int
	// Revenue sums orders that were paid and not cancelled.
	Revenue   int64
	Cancelled int
	Refunded  int
}

// OrderStats counts orders by status and summarises today.
func OrderStats(ctx context.Context, db DB) (Stats, error) {
	stats := Stats{ByStatus: map[saga.Status]int{}}
	for _, s := range saga.Statuses {
		stats.ByStatus[s] = 0
	}
	rows, err := db.Query(ctx, `SELECT status, count(*) FROM orders GROUP BY status`)
	if err != nil {
		return Stats{}, err
	}
	var status saga.Status
	var count int
	_, err = pgx.ForEachRow(rows, []any{&status, &count}, func() error {
		stats.ByStatus[status] = count
		return nil
	})
	if err != nil {
		return Stats{}, err
	}

	// "Today" follows the demo city's calendar day, not the server's time zone.
	// Kosovo has no zone of its own in the time zone database, so Europe/Tirane
	// stands in for Prishtina: it keeps the same clock, including summer time.
	err = db.QueryRow(ctx, `
		SELECT count(*),
		       coalesce(sum(total) FILTER (WHERE status NOT IN ('pending_payment', 'cancelled')), 0),
		       count(*) FILTER (WHERE status = 'cancelled'),
		       count(*) FILTER (WHERE refund_status = 'refunded')
		FROM orders
		WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Europe/Tirane') AT TIME ZONE 'Europe/Tirane'`,
	).Scan(&stats.Today.Orders, &stats.Today.Revenue, &stats.Today.Cancelled, &stats.Today.Refunded)
	return stats, err
}
