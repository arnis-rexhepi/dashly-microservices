package messaging

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	"dashly/contracts"
)

// Client keeps one connection to RabbitMQ alive. When the broker goes away it
// reconnects with backoff and restarts every consumer. Publishing while
// disconnected returns an error; the outbox relay simply tries again later.
type Client struct {
	url       string
	name      string
	log       *slog.Logger
	validator *contracts.Validator

	mu        sync.RWMutex
	conn      *amqp.Connection
	pubCh     *amqp.Channel
	returns   chan amqp.Return
	pubMu     sync.Mutex
	consumers []ConsumerSpec
}

// NewClient prepares a client. Nothing connects until Run is called.
// The name shows up in the RabbitMQ management UI next to the connection.
func NewClient(url, name string, validator *contracts.Validator, log *slog.Logger) *Client {
	return &Client{url: url, name: name, log: log, validator: validator}
}

// AddConsumer registers a consumer to start on every (re)connect. Call before Run.
func (c *Client) AddConsumer(spec ConsumerSpec) {
	c.consumers = append(c.consumers, spec)
}

// Run connects and serves until ctx is cancelled.
func (c *Client) Run(ctx context.Context) error {
	backoff := 500 * time.Millisecond
	for {
		err := c.session(ctx)
		if ctx.Err() != nil {
			return nil
		}
		c.log.Warn("rabbitmq connection lost, reconnecting", "error", err, "in", backoff.String())
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, 10*time.Second)
		if err == nil {
			backoff = 500 * time.Millisecond
		}
	}
}

// session runs one connection's lifetime: connect, start consumers, wait for close.
func (c *Client) session(ctx context.Context) error {
	conn, err := amqp.DialConfig(c.url, amqp.Config{Heartbeat: 10 * time.Second, Properties: amqp.Table{"connection_name": c.name}})
	if err != nil {
		return fmt.Errorf("dial: %w", err)
	}
	defer conn.Close()

	pubCh, err := conn.Channel()
	if err != nil {
		return fmt.Errorf("open publish channel: %w", err)
	}
	if err := pubCh.Confirm(false); err != nil {
		return fmt.Errorf("enable publisher confirms: %w", err)
	}
	// Messages published as mandatory that no queue receives come back here.
	// The buffer must outlast one publish: Publish drains it after every confirm.
	returns := pubCh.NotifyReturn(make(chan amqp.Return, 16))
	if err := DeclareExchanges(pubCh); err != nil {
		return err
	}

	sessionCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	var wg sync.WaitGroup
	for _, spec := range c.consumers {
		ch, err := conn.Channel()
		if err != nil {
			return fmt.Errorf("open consumer channel: %w", err)
		}
		cons := &consumer{spec: spec, ch: ch, client: c}
		if err := cons.start(); err != nil {
			return err
		}
		wg.Go(func() { cons.loop(sessionCtx) })
	}
	// Only report healthy once every queue exists and is bound, so nothing
	// published right after startup can be dropped for lack of a queue.
	c.mu.Lock()
	c.conn, c.pubCh, c.returns = conn, pubCh, returns
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		c.conn, c.pubCh, c.returns = nil, nil, nil
		c.mu.Unlock()
	}()
	c.log.Info("connected to rabbitmq", "consumers", len(c.consumers))

	closed := conn.NotifyClose(make(chan *amqp.Error, 1))
	select {
	case <-ctx.Done():
		cancel()
		wg.Wait()
		return nil
	case amqpErr := <-closed:
		cancel()
		wg.Wait()
		if amqpErr == nil {
			return errors.New("connection closed")
		}
		return amqpErr
	}
}

// Healthy reports whether the client is connected right now.
func (c *Client) Healthy(context.Context) error {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.conn == nil || c.conn.IsClosed() {
		return errors.New("not connected to rabbitmq")
	}
	return nil
}

// Publishing describes one outgoing message.
type Publishing struct {
	Exchange   string
	RoutingKey string
	MessageID  string
	Type       string
	Body       []byte
	Headers    amqp.Table
}

// ErrUnroutable means the broker accepted a message but no queue was bound to
// receive it, so it was dropped. The outbox treats it like any other failure
// and tries again later, so an event is never lost just because the service
// that consumes it has not created its queue yet.
var ErrUnroutable = errors.New("no queue is bound for this routing key")

// Publish sends a persistent, mandatory message and waits until the broker
// confirms it. Publishes on the shared channel are serialised so a returned
// message always belongs to the publish that is waiting.
func (c *Client) Publish(ctx context.Context, p Publishing) error {
	c.mu.RLock()
	ch, returns := c.pubCh, c.returns
	c.mu.RUnlock()
	if ch == nil {
		return errors.New("not connected to rabbitmq")
	}

	c.pubMu.Lock()
	defer c.pubMu.Unlock()
	drainReturns(returns)

	confirm, err := ch.PublishWithDeferredConfirmWithContext(ctx, p.Exchange, p.RoutingKey, true, false, amqp.Publishing{
		ContentType:  "application/json",
		DeliveryMode: amqp.Persistent,
		MessageId:    p.MessageID,
		Type:         p.Type,
		Timestamp:    time.Now(),
		Headers:      p.Headers,
		Body:         p.Body,
	})
	if err != nil {
		return fmt.Errorf("publish %s: %w", p.RoutingKey, err)
	}

	waitCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ok, err := confirm.WaitContext(waitCtx)
	if err != nil {
		return fmt.Errorf("wait for confirm of %s: %w", p.RoutingKey, err)
	}
	if !ok {
		return fmt.Errorf("broker rejected %s", p.RoutingKey)
	}
	// RabbitMQ sends basic.return before the confirm of the same message, and the
	// client library queues it before handing over the confirm, so it is here now.
	for _, r := range drainReturns(returns) {
		if r.MessageId == p.MessageID {
			return fmt.Errorf("publish %s: %w", p.RoutingKey, ErrUnroutable)
		}
	}
	return nil
}

// drainReturns empties the returns channel without blocking.
func drainReturns(returns chan amqp.Return) []amqp.Return {
	var out []amqp.Return
	for {
		select {
		case r := <-returns:
			out = append(out, r)
		default:
			return out
		}
	}
}
