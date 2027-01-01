// Package messaging connects to RabbitMQ, declares queues with retry and
// dead-letter queues, consumes messages safely and publishes with confirms.
package messaging

import (
	"fmt"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
)

// Names shared by every service, whatever its language.
const (
	// EventsExchange is the topic exchange all events and commands go through.
	EventsExchange = "dashly.events"
	// DeadLetterExchange receives messages that failed every retry.
	DeadLetterExchange = "dashly.dlx"

	HeaderRetryCount    = "x-retry-count"
	HeaderLastError     = "x-last-error"
	HeaderOriginalRoute = "x-original-routing-key"
	HeaderFailedAt      = "x-failed-at"
	HeaderRequestID     = "x-request-id"
	headerQueueType     = "x-queue-type"
	headerDLX           = "x-dead-letter-exchange"
	headerDLRoutingKey  = "x-dead-letter-routing-key"
	headerMessageTTL    = "x-message-ttl"
	quorum              = "quorum"
)

// RetryDelays are the waits before each new attempt. After the last one the
// message goes to the dead-letter queue for a human to inspect and replay.
var RetryDelays = []time.Duration{1 * time.Second, 5 * time.Second, 30 * time.Second}

// RetryQueue is the name of the delay queue for the given attempt (1-based).
func RetryQueue(queue string, attempt int) string { return fmt.Sprintf("%s.retry.%d", queue, attempt) }

// DeadLetterQueue is where a queue's failed messages end up.
func DeadLetterQueue(queue string) string { return queue + ".dlq" }

// DeclareExchanges creates the shared exchanges. Declaring is idempotent.
func DeclareExchanges(ch *amqp.Channel) error {
	if err := ch.ExchangeDeclare(EventsExchange, "topic", true, false, false, false, nil); err != nil {
		return fmt.Errorf("declare %s: %w", EventsExchange, err)
	}
	if err := ch.ExchangeDeclare(DeadLetterExchange, "direct", true, false, false, false, nil); err != nil {
		return fmt.Errorf("declare %s: %w", DeadLetterExchange, err)
	}
	return nil
}

// DeclareQueue creates a service queue, its retry delay queues and its dead-letter
// queue, and binds it to the given routing keys.
//
// A failed message is re-published to `<queue>.retry.N`. That queue has no
// consumer; when the message's TTL runs out RabbitMQ dead-letters it back into
// the main queue through the default exchange. That gives delayed retries
// without any plugin.
func DeclareQueue(ch *amqp.Channel, queue string, bindings []string) error {
	if err := DeclareExchanges(ch); err != nil {
		return err
	}
	_, err := ch.QueueDeclare(queue, true, false, false, false, amqp.Table{
		headerQueueType:    quorum,
		headerDLX:          DeadLetterExchange,
		headerDLRoutingKey: queue,
	})
	if err != nil {
		return fmt.Errorf("declare %s: %w", queue, err)
	}

	dlq := DeadLetterQueue(queue)
	if _, err := ch.QueueDeclare(dlq, true, false, false, false, amqp.Table{headerQueueType: quorum}); err != nil {
		return fmt.Errorf("declare %s: %w", dlq, err)
	}
	if err := ch.QueueBind(dlq, queue, DeadLetterExchange, false, nil); err != nil {
		return fmt.Errorf("bind %s: %w", dlq, err)
	}

	for i, delay := range RetryDelays {
		name := RetryQueue(queue, i+1)
		_, err := ch.QueueDeclare(name, true, false, false, false, amqp.Table{
			headerQueueType:    quorum,
			headerMessageTTL:   delay.Milliseconds(),
			headerDLX:          "",
			headerDLRoutingKey: queue,
		})
		if err != nil {
			return fmt.Errorf("declare %s: %w", name, err)
		}
	}

	for _, key := range bindings {
		if err := ch.QueueBind(queue, key, EventsExchange, false, nil); err != nil {
			return fmt.Errorf("bind %s to %s: %w", queue, key, err)
		}
	}
	return nil
}
