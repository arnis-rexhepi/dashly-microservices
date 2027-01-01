package service

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/url"
	"os"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"dashly/contracts"
	"dashly/kit/db"
	"dashly/kit/messaging"
	"dashly/kit/outbox"
	"dashly/order/internal/pricing"
	"dashly/order/internal/restaurant"
	"dashly/order/internal/saga"
	"dashly/order/internal/store"
	"dashly/order/migrations"
)

// The integration tests drive the saga against a real Postgres. They run only
// when TEST_DATABASE_URL is set, for example:
//
//	TEST_DATABASE_URL=postgres://postgres:dashly-dev-root@localhost:5435/postgres?sslmode=disable go test ./...
//
// Each run works in a throwaway schema that is dropped at the end.

const exampleRestaurantID = "a3bb189e-8bf9-4888-9912-ace4e6543002"

type harness struct {
	t         *testing.T
	svc       *Service
	pool      *pgxpool.Pool
	validator *contracts.Validator
	clock     *testClock
}

type testClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *testClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

// fakeQuoter prices every item at 400 cents at the example restaurant.
type fakeQuoter struct{}

func (fakeQuoter) Quote(_ context.Context, req restaurant.QuoteRequest) (restaurant.Quote, error) {
	q := restaurant.Quote{Restaurant: restaurant.Restaurant{
		ID: req.RestaurantID, Name: "Qebaptore te Sheshi", IsOpen: true, IsAcceptingOrders: true,
		Address:     contracts.Address{Line: "Rr. Garibaldi 8, Prishtinë", Location: contracts.GeoPoint{Lat: 42.6608, Lng: 21.1641}},
		DeliveryFee: 100, MinOrder: 500, Currency: "EUR",
	}}
	for _, it := range req.Items {
		total := 400 * int64(it.Quantity)
		q.Lines = append(q.Lines, restaurant.Line{MenuItemID: it.MenuItemID, Name: "Qebapa, 10 pieces", UnitPrice: 400, Quantity: it.Quantity, LineTotal: total})
		q.Subtotal += total
	}
	return q, nil
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	admin, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	schema := "order_test_" + uuid.NewString()[:8]
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE") })

	u, err := url.Parse(dbURL)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	if err := db.Migrate(ctx, u.String(), migrations.FS, log, outbox.Schema, outbox.InboxSchema); err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.New(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	validator := newValidator(t)
	clock := &testClock{now: time.Now().UTC()}
	svc := New(pool, outbox.NewWriter("order", validator), fakeQuoter{},
		Config{PaymentTimeout: 15 * time.Minute, RestaurantResponseTimeout: 5 * time.Minute}, log)
	svc.SetClock(clock.Now)
	return &harness{t: t, svc: svc, pool: pool, validator: validator, clock: clock}
}

func checkout(promo string) CheckoutInput {
	return CheckoutInput{
		RestaurantID: exampleRestaurantID,
		Items:        []ItemInput{{MenuItemID: "9b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b", Quantity: 2, Notes: "No onions"}},
		DeliveryAddress: contracts.Address{Line: "Rr. Fehmi Agani 20, Prishtinë",
			Location: contracts.GeoPoint{Lat: 42.6571, Lng: 21.1607}, Notes: "Second floor"},
		PromoCode: promo,
	}
}

// place creates an order for a fresh customer.
func (h *harness) place() (orderID, customerID string) {
	h.t.Helper()
	customerID = uuid.NewString()
	o, created, err := h.svc.PlaceOrder(context.Background(), Customer{ID: customerID, Name: "Arta Krasniqi"}, uuid.NewString(), checkout(""))
	if err != nil || !created {
		h.t.Fatalf("place order: created=%v err=%v", created, err)
	}
	return o.ID, customerID
}

// message builds a message from the example in packages/contracts, pointed at
// orderID, with a fresh message id. It must still pass the schema.
func (h *harness) message(eventType, orderID string) messaging.Message {
	h.t.Helper()
	raw, err := contracts.Example(eventType)
	if err != nil {
		h.t.Fatal(err)
	}
	var env map[string]any
	_ = json.Unmarshal(raw, &env)
	env["id"] = uuid.NewString()
	env["correlationId"] = orderID
	env["data"].(map[string]any)["orderId"] = orderID
	raw, _ = json.Marshal(env)
	valid, err := h.validator.Validate(raw)
	if err != nil {
		h.t.Fatalf("built %s does not match its schema: %v", eventType, err)
	}
	return messaging.Message{Envelope: valid}
}

func (h *harness) deliver(eventType, orderID string) {
	h.t.Helper()
	if err := h.svc.HandleMessage(context.Background(), h.message(eventType, orderID)); err != nil {
		h.t.Fatalf("handle %s: %v", eventType, err)
	}
}

func (h *harness) steps(orderID string) []saga.Step {
	h.t.Helper()
	o, err := h.svc.GetOrder(context.Background(), orderID)
	if err != nil {
		h.t.Fatal(err)
	}
	steps := make([]saga.Step, len(o.Timeline))
	for i, e := range o.Timeline {
		steps[i] = e.Step
	}
	return steps
}

// outboxFor lists the routing keys queued for an order, oldest first.
func (h *harness) outboxFor(orderID string) []string {
	h.t.Helper()
	rows, err := h.pool.Query(context.Background(),
		`SELECT routing_key FROM outbox WHERE payload->>'correlationId' = $1 ORDER BY created_at, id`, orderID)
	if err != nil {
		h.t.Fatal(err)
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var k string
		_ = rows.Scan(&k)
		keys = append(keys, k)
	}
	return keys
}

// refundReason returns the reason of the order's refund command, or "".
func (h *harness) refundReason(orderID string) string {
	h.t.Helper()
	var reason string
	_ = h.pool.QueryRow(context.Background(),
		`SELECT payload->'data'->>'reason' FROM outbox WHERE routing_key = 'payment.refund_requested.v1' AND payload->>'correlationId' = $1`,
		orderID).Scan(&reason)
	return reason
}

func (h *harness) expectOrder(orderID string, status saga.Status, refund saga.RefundStatus, reason saga.Reason) {
	h.t.Helper()
	o, err := h.svc.GetOrder(context.Background(), orderID)
	if err != nil {
		h.t.Fatal(err)
	}
	if o.Status != status || o.RefundStatus != refund || o.CancellationReason != reason {
		h.t.Fatalf("order is %s/%s/%q, want %s/%s/%q", o.Status, o.RefundStatus, o.CancellationReason, status, refund, reason)
	}
}

func TestIntegrationHappyPath(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	id, _ := h.place()

	o, _ := h.svc.GetOrder(ctx, id)
	if o.Total != 800+100+40 || o.PickupAddress.Line != "Rr. Garibaldi 8, Prishtinë" || o.Items[0].Notes != "No onions" {
		t.Fatalf("order stored wrongly: %+v", o)
	}

	h.deliver(contracts.PaymentSucceeded, id)
	h.deliver(contracts.RestaurantOrderAccepted, id)
	h.deliver(contracts.DeliveryCourierAssigned, id)
	h.deliver(contracts.RestaurantOrderReady, id)
	h.deliver(contracts.DeliveryPickedUp, id)
	h.deliver(contracts.DeliveryDelivered, id)

	h.expectOrder(id, saga.Delivered, saga.RefundNone, saga.ReasonNone)
	o, _ = h.svc.GetOrder(ctx, id)
	courierName, _ := exampleCourier(t)
	if o.Courier == nil || o.Courier.Name != courierName || o.RespondBy == nil || o.ReadyBy == nil || o.EstimatedDeliveryAt == nil {
		t.Fatalf("saga data missing: courier %+v respondBy %v readyBy %v", o.Courier, o.RespondBy, o.ReadyBy)
	}
	wantSteps := []saga.Step{saga.StepPlaced, saga.StepPaid, saga.StepAccepted, saga.StepCourierAssigned, saga.StepReady, saga.StepPickedUp, saga.StepDelivered}
	if got := h.steps(id); !slices.Equal(got, wantSteps) {
		t.Fatalf("timeline %v, want %v", got, wantSteps)
	}
	wantOutbox := []string{
		"order.created.v1",
		"order.status_changed.v1", "order.paid.v1",
		"order.status_changed.v1", "delivery.assignment_requested.v1",
		"order.status_changed.v1", // courier assigned
		"order.status_changed.v1", // ready
		"order.status_changed.v1", // picked up
		"order.status_changed.v1", // delivered
	}
	if got := h.outboxFor(id); !slices.Equal(got, wantOutbox) {
		t.Fatalf("outbox %v\nwant   %v", got, wantOutbox)
	}
}

func TestIntegrationDuplicateAndOutOfOrderMessages(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	id, _ := h.place()

	paid := h.message(contracts.PaymentSucceeded, id)
	if err := h.svc.HandleMessage(ctx, paid); err != nil {
		t.Fatal(err)
	}
	if err := h.svc.HandleMessage(ctx, paid); !errors.Is(err, messaging.ErrDuplicate) {
		t.Fatalf("second delivery: got %v, want ErrDuplicate", err)
	}

	// Delivered before picked up does not fit: acknowledged, order untouched.
	h.deliver(contracts.DeliveryDelivered, id)
	h.expectOrder(id, saga.Paid, saga.RefundNone, saga.ReasonNone)
	if n := len(h.outboxFor(id)); n != 3 {
		t.Fatalf("an ignored message queued events: %d outbox rows", n)
	}

	// A message from another restaurant is refused for good.
	msg := h.message(contracts.RestaurantOrderAccepted, id)
	var data map[string]any
	_ = json.Unmarshal(msg.Envelope.Data, &data)
	data["restaurantId"] = uuid.NewString()
	msg.Envelope.Data, _ = json.Marshal(data)
	err := h.svc.HandleMessage(ctx, msg)
	if err == nil || errors.Is(err, messaging.ErrDuplicate) {
		t.Fatalf("got %v, want a permanent error", err)
	}

	// An unknown order may simply not be committed yet, so the error is retryable.
	err = h.svc.HandleMessage(ctx, h.message(contracts.PaymentSucceeded, uuid.NewString()))
	if err == nil || errors.Is(err, messaging.ErrDuplicate) {
		t.Fatalf("got %v, want a retryable error", err)
	}
	var count int
	_ = h.pool.QueryRow(ctx, `SELECT count(*) FROM processed_messages`).Scan(&count)
	if count != 2 {
		t.Fatalf("failed messages must not be marked as processed: %d rows", count)
	}
}

func TestIntegrationRestaurantRejects(t *testing.T) {
	h := newHarness(t)
	id, _ := h.place()
	h.deliver(contracts.PaymentSucceeded, id)
	h.deliver(contracts.RestaurantOrderRejected, id)

	h.expectOrder(id, saga.Cancelled, saga.RefundPending, saga.ReasonRestaurantRejected)
	if reason := h.refundReason(id); reason != "restaurant_rejected" {
		t.Fatalf("refund reason %q", reason)
	}
	got := h.outboxFor(id)
	wantTail := []string{"order.status_changed.v1", "order.cancelled.v1", "payment.refund_requested.v1"}
	if !slices.Equal(got[len(got)-3:], wantTail) {
		t.Fatalf("outbox %v ends wrongly", got)
	}

	h.deliver(contracts.PaymentRefunded, id)
	h.expectOrder(id, saga.Cancelled, saga.RefundRefunded, saga.ReasonRestaurantRejected)
	if steps := h.steps(id); !slices.Equal(steps, []saga.Step{saga.StepPlaced, saga.StepPaid, saga.StepCancelled, saga.StepRefunded}) {
		t.Fatalf("timeline %v", steps)
	}

	// A late acceptance after the cancellation must not revive the order.
	h.deliver(contracts.RestaurantOrderAccepted, id)
	h.expectOrder(id, saga.Cancelled, saga.RefundRefunded, saga.ReasonRestaurantRejected)
}

func TestIntegrationNoCourierFound(t *testing.T) {
	h := newHarness(t)
	id, _ := h.place()
	h.deliver(contracts.PaymentSucceeded, id)
	h.deliver(contracts.RestaurantOrderAccepted, id)
	h.deliver(contracts.RestaurantOrderReady, id)
	h.deliver(contracts.DeliveryNoCourierFound, id)

	h.expectOrder(id, saga.Cancelled, saga.RefundPending, saga.ReasonNoCourierFound)
	if reason := h.refundReason(id); reason != "no_courier_found" {
		t.Fatalf("refund reason %q", reason)
	}
	var refundRequired bool
	_ = h.pool.QueryRow(context.Background(),
		`SELECT (payload->'data'->>'refundRequired')::bool FROM outbox WHERE routing_key = 'order.cancelled.v1' AND payload->>'correlationId' = $1`,
		id).Scan(&refundRequired)
	if !refundRequired {
		t.Fatal("order.cancelled must say a refund is coming")
	}
}

func TestIntegrationTimers(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	unpaid, _ := h.place()
	ignored, _ := h.place()
	h.deliver(contracts.PaymentSucceeded, ignored)

	// Nothing is overdue yet.
	if n, err := h.svc.ExpireOverdue(ctx); err != nil || n != 0 {
		t.Fatalf("expired %d (%v) too early", n, err)
	}

	// After 6 minutes the restaurant missed its 5-minute window, payment is still allowed.
	h.clock.Advance(6 * time.Minute)
	if n, err := h.svc.ExpireOverdue(ctx); err != nil || n != 1 {
		t.Fatalf("expired %d (%v), want 1", n, err)
	}
	h.expectOrder(ignored, saga.Cancelled, saga.RefundPending, saga.ReasonRestaurantTimeout)
	if reason := h.refundReason(ignored); reason != "restaurant_timeout" {
		t.Fatalf("refund reason %q", reason)
	}
	h.expectOrder(unpaid, saga.PendingPayment, saga.RefundNone, saga.ReasonNone)

	// After 16 minutes the unpaid order is cancelled without a refund.
	h.clock.Advance(10 * time.Minute)
	if n, err := h.svc.ExpireOverdue(ctx); err != nil || n != 1 {
		t.Fatalf("expired %d (%v), want 1", n, err)
	}
	h.expectOrder(unpaid, saga.Cancelled, saga.RefundNone, saga.ReasonPaymentTimeout)
	if reason := h.refundReason(unpaid); reason != "" {
		t.Fatal("an unpaid order must not be refunded")
	}

	// The customer pays at the last second anyway: the money goes back.
	h.deliver(contracts.PaymentSucceeded, unpaid)
	h.expectOrder(unpaid, saga.Cancelled, saga.RefundPending, saga.ReasonPaymentTimeout)
	if reason := h.refundReason(unpaid); reason != "payment_timeout" {
		t.Fatalf("late payment refund reason %q", reason)
	}
}

func TestIntegrationCustomerCancel(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()

	unpaid, customer := h.place()
	if _, err := h.svc.CancelOrder(ctx, uuid.NewString(), unpaid); !errors.Is(err, ErrNotFound) {
		t.Fatalf("someone else's cancel: got %v, want ErrNotFound", err)
	}
	if _, err := h.svc.CancelOrder(ctx, customer, unpaid); err != nil {
		t.Fatal(err)
	}
	h.expectOrder(unpaid, saga.Cancelled, saga.RefundNone, saga.ReasonCustomerCancelled)

	paid, customer := h.place()
	h.deliver(contracts.PaymentSucceeded, paid)
	if _, err := h.svc.CancelOrder(ctx, customer, paid); err != nil {
		t.Fatal(err)
	}
	h.expectOrder(paid, saga.Cancelled, saga.RefundPending, saga.ReasonCustomerCancelled)

	preparing, customer := h.place()
	h.deliver(contracts.PaymentSucceeded, preparing)
	h.deliver(contracts.RestaurantOrderAccepted, preparing)
	if _, err := h.svc.CancelOrder(ctx, customer, preparing); !errors.Is(err, ErrCannotCancel) {
		t.Fatalf("got %v, want ErrCannotCancel", err)
	}
}

func TestIntegrationIdempotencyAndPromo(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	arta := Customer{ID: uuid.NewString(), Name: "Arta"}

	first, created, err := h.svc.PlaceOrder(ctx, arta, "key-1", checkout("welcome10"))
	if err != nil || !created || first.Discount != 80 || first.PromoCode != pricing.WelcomePromo {
		t.Fatalf("first order with promo: created=%v discount=%d err=%v", created, first.Discount, err)
	}

	again, created, err := h.svc.PlaceOrder(ctx, arta, "key-1", checkout("welcome10"))
	if err != nil || created || again.ID != first.ID {
		t.Fatalf("retry must return the same order: created=%v id=%s err=%v", created, again.ID, err)
	}
	if _, _, err := h.svc.PlaceOrder(ctx, arta, "key-1", checkout("")); !errors.Is(err, ErrIdempotencyKeyReused) {
		t.Fatalf("same key, other body: got %v", err)
	}
	// Another customer may use the same key value.
	if _, created, err := h.svc.PlaceOrder(ctx, Customer{ID: uuid.NewString()}, "key-1", checkout("")); err != nil || !created {
		t.Fatalf("keys are per customer: created=%v err=%v", created, err)
	}

	if _, _, err := h.svc.PlaceOrder(ctx, arta, "key-2", checkout("WELCOME10")); !errors.Is(err, pricing.ErrPromoNotApplicable) {
		t.Fatalf("second order with promo: got %v", err)
	}
	if _, err := h.svc.QuoteOrder(ctx, arta, checkout("WELCOME10")); !errors.Is(err, pricing.ErrPromoNotApplicable) {
		t.Fatalf("quote with used promo: got %v", err)
	}

	// Once the first order is cancelled, the promo is available again.
	if _, err := h.svc.CancelOrder(ctx, arta.ID, first.ID); err != nil {
		t.Fatal(err)
	}
	if _, created, err := h.svc.PlaceOrder(ctx, arta, "key-3", checkout("WELCOME10")); err != nil || !created {
		t.Fatalf("promo after a cancelled first order: created=%v err=%v", created, err)
	}

	var orders int
	_ = h.pool.QueryRow(ctx, `SELECT count(*) FROM orders WHERE customer_id = $1`, arta.ID).Scan(&orders)
	if orders != 2 {
		t.Fatalf("customer has %d orders, want 2", orders)
	}
}

func TestIntegrationConcurrentCheckoutsWithSameKey(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	arta := Customer{ID: uuid.NewString(), Name: "Arta"}

	var wg sync.WaitGroup
	ids := make([]string, 5)
	errs := make([]error, 5)
	for i := range ids {
		wg.Go(func() {
			o, _, err := h.svc.PlaceOrder(ctx, arta, "double-click", checkout(""))
			ids[i], errs[i] = o.ID, err
		})
	}
	wg.Wait()
	for i := range ids {
		if errs[i] != nil || ids[i] != ids[0] {
			t.Fatalf("parallel retries must all get one order: ids %v errs %v", ids, errs)
		}
	}
}

func TestIntegrationListsAndStats(t *testing.T) {
	h := newHarness(t)
	ctx := context.Background()
	id, customer := h.place()
	h.deliver(contracts.PaymentSucceeded, id)
	h.place()

	mine, err := h.svc.ListOrders(ctx, listFilter(customer, ""))
	if err != nil || mine.Total != 1 || mine.Orders[0].ID != id {
		t.Fatalf("customer list: %+v %v", mine, err)
	}
	paid, err := h.svc.ListOrders(ctx, listFilter("", saga.Paid))
	if err != nil || paid.Total != 1 {
		t.Fatalf("status filter: %+v %v", paid, err)
	}
	stats, err := h.svc.Stats(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if stats.ByStatus[saga.Paid] != 1 || stats.ByStatus[saga.PendingPayment] != 1 || stats.Today.Orders != 2 ||
		stats.Today.Revenue != 940 || stats.ByStatus[saga.Delivered] != 0 {
		t.Fatalf("unexpected stats %+v", stats)
	}
}

func listFilter(customerID string, status saga.Status) store.ListFilter {
	return store.ListFilter{CustomerID: customerID, Status: status, Page: 1, PageSize: 20}
}
