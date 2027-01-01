package outbox_test

import (
	"context"
	"encoding/json"
	"io/fs"
	"log/slog"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	amqp "github.com/rabbitmq/amqp091-go"

	"dashly/contracts"
	"dashly/kit/messaging"
	"dashly/kit/outbox"
)

// Runs against real Postgres and RabbitMQ when both URLs are set, for example:
//
//	TEST_DATABASE_URL=postgres://postgres:dashly-dev-root@localhost:5435/postgres \
//	RABBITMQ_URL=amqp://dashly:dashly-dev@localhost:5672 go test ./outbox/
func TestOutboxToConsumerEndToEnd(t *testing.T) {
	dbURL, mqURL := os.Getenv("TEST_DATABASE_URL"), os.Getenv("RABBITMQ_URL")
	if dbURL == "" || mqURL == "" {
		t.Skip("TEST_DATABASE_URL and RABBITMQ_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	log := slog.New(slog.DiscardHandler)

	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	schema := "kit_test_" + uuid.NewString()[:8]
	mustExec(t, pool, "CREATE SCHEMA "+schema)
	defer mustExec(t, pool, "DROP SCHEMA "+schema+" CASCADE")
	cfg := pool.Config()
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool2, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool2.Close()
	for _, schema := range []fs.FS{outbox.Schema, outbox.InboxSchema} {
		applySchema(t, pool2, schema)
	}

	validator, err := contracts.NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	client := messaging.NewClient(mqURL, "kit-test", validator, log)

	// The test shares the broker with any services running locally, and they hear
	// every event on dashly.events. A location update for an unknown order is the one
	// event they all ignore: it changes no data and reaches no open socket. Real
	// couriers' updates reach this queue too, so the handler skips other orders.
	orderID := uuid.NewString()
	queue := "test." + uuid.NewString()[:8]
	// Queues outlive the connection, so remove them even when the test fails.
	t.Cleanup(func() {
		conn, err := amqp.Dial(mqURL)
		if err != nil {
			return
		}
		defer conn.Close()
		ch, err := conn.Channel()
		if err != nil {
			return
		}
		for _, q := range []string{queue, messaging.DeadLetterQueue(queue), messaging.RetryQueue(queue, 1), messaging.RetryQueue(queue, 2), messaging.RetryQueue(queue, 3)} {
			_, _ = ch.QueueDelete(q, false, false, false)
		}
	})
	received := make(chan messaging.Message, 4)
	client.AddConsumer(messaging.ConsumerSpec{
		Queue:    queue,
		Bindings: []string{contracts.RoutingKey(contracts.DeliveryLocationUpdated, 1)},
		Handler: func(ctx context.Context, msg messaging.Message) error {
			var data struct {
				OrderID string `json:"orderId"`
			}
			if json.Unmarshal(msg.Envelope.Data, &data) != nil || data.OrderID != orderID {
				return nil
			}
			// The inbox must make a second delivery of the same message a no-op.
			err := outbox.HandleOnce(ctx, pool2, "test", msg, func(pgx.Tx) error { return nil })
			if err == nil {
				received <- msg
			}
			return err
		},
	})
	runCtx, stop := context.WithCancel(ctx)
	go func() { _ = client.Run(runCtx) }()
	defer stop()
	waitUntil(t, func() bool { return client.Healthy(ctx) == nil })

	writer := outbox.NewWriter("test", validator)
	err = outbox.InTx(ctx, pool2, func(tx pgx.Tx) error {
		return writer.Enqueue(ctx, tx, outbox.Event{
			Type: contracts.DeliveryLocationUpdated,
			Data: map[string]any{
				"courierId":  uuid.NewString(),
				"orderId":    orderID,
				"deliveryId": uuid.NewString(),
				"location":   map[string]float64{"lat": 42.6629, "lng": 21.1655},
				"heading":    135,
				"etaSeconds": 420,
				"recordedAt": time.Now().UTC().Format(time.RFC3339Nano),
			},
		})
	})
	if err != nil {
		t.Fatal(err)
	}

	relay := &outbox.Relay{Pool: pool2, Publisher: client, Log: log, Interval: 50 * time.Millisecond, Inbox: true}
	go relay.Run(runCtx)

	select {
	case msg := <-received:
		var data struct {
			OrderID string `json:"orderId"`
		}
		_ = json.Unmarshal(msg.Envelope.Data, &data)
		if data.OrderID != orderID {
			t.Fatalf("got order %s, want %s", data.OrderID, orderID)
		}
		// Publish the very same message again: it must be recognised as a duplicate.
		raw, _ := json.Marshal(msg.Envelope)
		_ = client.Publish(ctx, messaging.Publishing{
			Exchange: messaging.EventsExchange, RoutingKey: msg.Envelope.RoutingKey(),
			MessageID: msg.Envelope.ID, Body: raw, Headers: amqp.Table{},
		})
		select {
		case <-received:
			t.Fatal("duplicate message was processed twice")
		case <-time.After(time.Second):
		}
	case <-ctx.Done():
		var n, pub int
		_ = pool2.QueryRow(context.Background(), "SELECT count(*), count(published_at) FROM outbox").Scan(&n, &pub)
		t.Fatalf("message never arrived (outbox rows=%d published=%d)", n, pub)
	}

	var unpublished int
	_ = pool2.QueryRow(ctx, "SELECT count(*) FROM outbox WHERE published_at IS NULL").Scan(&unpublished)
	if unpublished != 0 {
		t.Fatalf("%d outbox rows still unpublished", unpublished)
	}
}

// applySchema runs the shared schema files the same way every service gets them.
// They hold only goose "Up" statements, so the files can run as they are.
func applySchema(t *testing.T, pool *pgxpool.Pool, schema fs.FS) {
	t.Helper()
	files, err := fs.Glob(schema, "*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("no schema files: %v", err)
	}
	for _, name := range files {
		sql, err := fs.ReadFile(schema, name)
		if err != nil {
			t.Fatal(err)
		}
		mustExec(t, pool, string(sql))
	}
}

func mustExec(t *testing.T, pool *pgxpool.Pool, sql string) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), sql); err != nil {
		t.Fatal(err)
	}
}

func waitUntil(t *testing.T, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting")
		}
		time.Sleep(50 * time.Millisecond)
	}
}
