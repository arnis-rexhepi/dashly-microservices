package messaging

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"

	"dashly/contracts"
	"dashly/kit/logx"
	"dashly/kit/metrics"
)

// Message is a validated message handed to a Handler.
type Message struct {
	Envelope contracts.Envelope
	// Attempt is 0 on first delivery and grows with every retry.
	Attempt int
}

// Handler processes one message. Return nil to acknowledge it, ErrDuplicate when
// it was already handled, Permanent(err) when retrying cannot help, or any other
// error to retry later with backoff.
type Handler func(ctx context.Context, msg Message) error

// ConsumerSpec describes a queue and what to do with its messages.
type ConsumerSpec struct {
	Queue    string
	Bindings []string
	Handler  Handler
	// Prefetch caps unacknowledged messages in flight; defaults to 16.
	Prefetch int
}

// ErrDuplicate tells the consumer the message was already processed earlier.
var ErrDuplicate = errors.New("message already processed")

type permanentError struct{ err error }

func (p permanentError) Error() string { return p.err.Error() }
func (p permanentError) Unwrap() error { return p.err }

// Permanent marks an error that no retry can fix, so the message goes straight
// to the dead-letter queue.
func Permanent(err error) error { return permanentError{err} }

type consumer struct {
	spec   ConsumerSpec
	ch     *amqp.Channel
	client *Client
	deliv  <-chan amqp.Delivery
}

func (c *consumer) start() error {
	if err := DeclareQueue(c.ch, c.spec.Queue, c.spec.Bindings); err != nil {
		return err
	}
	prefetch := c.spec.Prefetch
	if prefetch == 0 {
		prefetch = 16
	}
	if err := c.ch.Qos(prefetch, 0, false); err != nil {
		return fmt.Errorf("set prefetch: %w", err)
	}
	deliv, err := c.ch.Consume(c.spec.Queue, c.client.name, false, false, false, false, nil)
	if err != nil {
		return fmt.Errorf("consume %s: %w", c.spec.Queue, err)
	}
	c.deliv = deliv
	return nil
}

func (c *consumer) loop(ctx context.Context) {
	var inFlight sync.WaitGroup
	defer func() {
		// Let running handlers finish before the channel closes, so their acks land.
		inFlight.Wait()
		_ = c.ch.Close()
	}()
	for {
		select {
		case <-ctx.Done():
			_ = c.ch.Cancel(c.client.name, false)
			return
		case d, ok := <-c.deliv:
			if !ok {
				return
			}
			inFlight.Go(func() { c.handle(ctx, d) })
		}
	}
}

var tracer = otel.Tracer("dashly/kit/messaging")

func (c *consumer) handle(ctx context.Context, d amqp.Delivery) {
	log := c.client.log
	route := d.RoutingKey
	if original, ok := d.Headers[HeaderOriginalRoute].(string); ok {
		route = original
	}

	ctx = otel.GetTextMapPropagator().Extract(ctx, HeaderCarrier(d.Headers))
	if id, ok := d.Headers[HeaderRequestID].(string); ok {
		ctx = logx.WithRequestID(ctx, id)
	}
	ctx, span := tracer.Start(ctx, "process "+route,
		trace.WithSpanKind(trace.SpanKindConsumer),
		trace.WithAttributes(
			attribute.String("messaging.system", "rabbitmq"),
			attribute.String("messaging.destination.name", c.spec.Queue),
			attribute.String("messaging.rabbitmq.destination.routing_key", route),
			attribute.String("messaging.message.id", d.MessageId),
		))
	defer span.End()

	start := time.Now()
	defer func() { metrics.MessageHandleDuration.WithLabelValues(route).Observe(time.Since(start).Seconds()) }()

	env, err := c.client.validator.Validate(d.Body)
	if err != nil {
		// A message that breaks its contract will never succeed; park it.
		log.ErrorContext(ctx, "invalid message", "routing_key", route, "error", err)
		span.SetStatus(codes.Error, "invalid message")
		c.deadLetter(ctx, d, route, err)
		metrics.MessagesConsumed.WithLabelValues(route, "invalid").Inc()
		return
	}

	attempt := retryCount(d.Headers)
	err = c.spec.Handler(ctx, Message{Envelope: env, Attempt: attempt})
	switch {
	case err == nil:
		_ = d.Ack(false)
		metrics.MessagesConsumed.WithLabelValues(route, "success").Inc()
	case errors.Is(err, ErrDuplicate):
		_ = d.Ack(false)
		log.InfoContext(ctx, "duplicate message skipped", "routing_key", route, "message_id", env.ID)
		metrics.MessagesConsumed.WithLabelValues(route, "duplicate").Inc()
	case isPermanent(err) || attempt >= len(RetryDelays):
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		log.ErrorContext(ctx, "message failed for good, moving to dead-letter queue",
			"routing_key", route, "message_id", env.ID, "attempt", attempt, "error", err)
		c.deadLetter(ctx, d, route, err)
		metrics.MessagesConsumed.WithLabelValues(route, "dead_letter").Inc()
	default:
		span.RecordError(err)
		log.WarnContext(ctx, "message failed, will retry",
			"routing_key", route, "message_id", env.ID, "attempt", attempt+1, "in", RetryDelays[attempt].String(), "error", err)
		c.retry(ctx, d, route, attempt+1, err)
		metrics.MessagesConsumed.WithLabelValues(route, "retry").Inc()
	}
}

// retry re-publishes a copy to the delay queue for this attempt, then acks the original.
func (c *consumer) retry(ctx context.Context, d amqp.Delivery, route string, attempt int, cause error) {
	headers := copyHeaders(d.Headers)
	headers[HeaderRetryCount] = int32(attempt)
	headers[HeaderOriginalRoute] = route
	headers[HeaderLastError] = truncate(cause.Error(), 500)
	c.republish(ctx, d, Publishing{
		Exchange: "", RoutingKey: RetryQueue(c.spec.Queue, attempt),
		MessageID: d.MessageId, Type: d.Type, Body: d.Body, Headers: headers,
	})
}

// deadLetter parks the message in the DLQ with the reason attached, then acks it.
func (c *consumer) deadLetter(ctx context.Context, d amqp.Delivery, route string, cause error) {
	headers := copyHeaders(d.Headers)
	headers[HeaderOriginalRoute] = route
	headers[HeaderLastError] = truncate(cause.Error(), 500)
	headers[HeaderFailedAt] = time.Now().UTC().Format(time.RFC3339)
	c.republish(ctx, d, Publishing{
		Exchange: DeadLetterExchange, RoutingKey: c.spec.Queue,
		MessageID: d.MessageId, Type: d.Type, Body: d.Body, Headers: headers,
	})
}

func (c *consumer) republish(ctx context.Context, d amqp.Delivery, p Publishing) {
	// Detach from the handler's deadline: moving the message must not be cut short.
	pubCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := c.client.Publish(pubCtx, p); err != nil {
		// Could not move it; put it back so it is not lost.
		c.client.log.ErrorContext(ctx, "could not move message, requeueing", "error", err)
		_ = d.Nack(false, true)
		return
	}
	_ = d.Ack(false)
}

func retryCount(h amqp.Table) int {
	switch v := h[HeaderRetryCount].(type) {
	case int32:
		return int(v)
	case int64:
		return int(v)
	case int:
		return v
	default:
		return 0
	}
}

func isPermanent(err error) bool {
	var p permanentError
	return errors.As(err, &p)
}

func copyHeaders(h amqp.Table) amqp.Table {
	out := make(amqp.Table, len(h)+4)
	for k, v := range h {
		// x-death is RabbitMQ's own bookkeeping and grows with every hop.
		if k == "x-death" || strings.HasPrefix(k, "x-first-death") || strings.HasPrefix(k, "x-last-death") {
			continue
		}
		out[k] = v
	}
	return out
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
