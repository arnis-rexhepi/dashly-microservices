package messaging_test

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"testing"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	"dashly/contracts"
	"dashly/kit/messaging"
)

// Runs against a real broker:
//
//	RABBITMQ_URL=amqp://dashly:dashly-dev@localhost:5672 go test ./messaging/
func TestPublishReportsMessagesNoQueueReceives(t *testing.T) {
	url := os.Getenv("RABBITMQ_URL")
	if url == "" {
		t.Skip("RABBITMQ_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	validator, err := contracts.NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	client := messaging.NewClient(url, "kit-test", validator, slog.New(slog.DiscardHandler))
	go func() { _ = client.Run(ctx) }()
	for client.Healthy(ctx) != nil {
		if ctx.Err() != nil {
			t.Fatal("never connected")
		}
		time.Sleep(20 * time.Millisecond)
	}

	// A private exchange: on dashly.events a running notification service binds
	// every key, so nothing there is ever unroutable.
	conn, err := amqp.Dial(url)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	ch, err := conn.Channel()
	if err != nil {
		t.Fatal(err)
	}
	exchange := fmt.Sprintf("kit-test.%d", time.Now().UnixNano())
	if err := ch.ExchangeDeclare(exchange, "topic", false, true, false, false, nil); err != nil {
		t.Fatal(err)
	}
	const key = "kit-test.unbound"
	publish := func(id string) error {
		return client.Publish(ctx, messaging.Publishing{
			Exchange: exchange, RoutingKey: key, MessageID: id,
			Body: []byte(`{}`), Headers: amqp.Table{},
		})
	}

	if err := publish("first"); !errors.Is(err, messaging.ErrUnroutable) {
		t.Fatalf("publish with no queue bound: got %v, want ErrUnroutable", err)
	}

	q, err := ch.QueueDeclare("", false, true, true, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := ch.QueueBind(q.Name, key, exchange, false, nil); err != nil {
		t.Fatal(err)
	}

	if err := publish("second"); err != nil {
		t.Fatalf("publish once a queue is bound: %v", err)
	}
}
