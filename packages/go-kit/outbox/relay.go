package outbox

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	"dashly/kit/messaging"
	"dashly/kit/metrics"
)

// Publisher sends one message; messaging.Client implements it.
type Publisher interface {
	Publish(ctx context.Context, p messaging.Publishing) error
}

// Relay publishes outbox rows in creation order and marks them as sent.
type Relay struct {
	Pool      *pgxpool.Pool
	Publisher Publisher
	Log       *slog.Logger
	// Interval is the pause when the outbox is empty; defaults to 200ms.
	Interval time.Duration
	// BatchSize caps rows per transaction; defaults to 100.
	BatchSize int
	// Retention is how long sent rows are kept for debugging; defaults to 3 days.
	Retention time.Duration
	// Inbox turns on the cleanup of old processed_messages rows. Set it in services
	// that consume messages; a publish-only service has no such table.
	Inbox bool
}

var relayTracer = otel.Tracer("dashly/kit/outbox")

// Run publishes until ctx is cancelled.
func (r *Relay) Run(ctx context.Context) {
	interval := orDefault(r.Interval, 200*time.Millisecond)
	housekeeping := time.NewTicker(30 * time.Second)
	defer housekeeping.Stop()

	for {
		sent, err := r.publishBatch(ctx)
		if err != nil && ctx.Err() == nil {
			r.Log.Warn("outbox publish failed, will retry", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-housekeeping.C:
			r.housekeeping(ctx)
		default:
		}
		if sent == 0 || err != nil {
			select {
			case <-ctx.Done():
				return
			case <-time.After(interval):
			}
		}
	}
}

// publishBatch locks a batch of unsent rows, publishes them in order and marks
// them sent. SKIP LOCKED lets several replicas run relays without sending the
// same row twice at the same time.
func (r *Relay) publishBatch(ctx context.Context) (int, error) {
	tx, err := r.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	limit := r.BatchSize
	if limit == 0 {
		limit = 100
	}
	rows, err := tx.Query(ctx, `
		SELECT id, routing_key, payload, headers FROM outbox
		WHERE published_at IS NULL
		ORDER BY created_at
		LIMIT $1
		FOR UPDATE SKIP LOCKED`, limit)
	if err != nil {
		return 0, err
	}
	type row struct {
		id, routingKey string
		payload        []byte
		headers        map[string]string
	}
	var batch []row
	for rows.Next() {
		var rw row
		var rawHeaders []byte
		if err := rows.Scan(&rw.id, &rw.routingKey, &rw.payload, &rawHeaders); err != nil {
			rows.Close()
			return 0, err
		}
		if err := json.Unmarshal(rawHeaders, &rw.headers); err != nil {
			// The event can still be published; it only loses its trace link.
			r.Log.WarnContext(ctx, "outbox row has unreadable headers", "id", rw.id, "error", err)
		}
		batch = append(batch, rw)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}

	sent := 0
	var publishErr error
	for _, rw := range batch {
		if publishErr = r.publishOne(ctx, rw.id, rw.routingKey, rw.payload, rw.headers); publishErr != nil {
			if _, err := tx.Exec(ctx, `UPDATE outbox SET attempts = attempts + 1, last_error = $2 WHERE id = $1`, rw.id, publishErr.Error()); err != nil {
				r.Log.WarnContext(ctx, "could not record outbox publish failure", "id", rw.id, "error", err)
			}
			// Stop here so later events never overtake this one.
			break
		}
		if _, err := tx.Exec(ctx, `UPDATE outbox SET published_at = now(), attempts = attempts + 1 WHERE id = $1`, rw.id); err != nil {
			return sent, err
		}
		sent++
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return sent, publishErr
}

func (r *Relay) publishOne(ctx context.Context, id, routingKey string, payload []byte, stored map[string]string) error {
	// Continue the trace of the request that created the event.
	parent := otel.GetTextMapPropagator().Extract(ctx, messaging.HeaderCarrier(toTable(stored)))
	spanCtx, span := relayTracer.Start(parent, "publish "+routingKey,
		trace.WithSpanKind(trace.SpanKindProducer),
		trace.WithAttributes(
			attribute.String("messaging.system", "rabbitmq"),
			attribute.String("messaging.destination.name", messaging.EventsExchange),
			attribute.String("messaging.rabbitmq.destination.routing_key", routingKey),
			attribute.String("messaging.message.id", id),
		))
	defer span.End()

	headers := toTable(stored)
	otel.GetTextMapPropagator().Inject(spanCtx, messaging.HeaderCarrier(headers))

	var env struct {
		Type string `json:"type"`
	}
	_ = json.Unmarshal(payload, &env)

	err := r.Publisher.Publish(spanCtx, messaging.Publishing{
		Exchange: messaging.EventsExchange, RoutingKey: routingKey,
		MessageID: id, Type: env.Type, Body: payload, Headers: headers,
	})
	if err != nil {
		span.RecordError(err)
		return err
	}
	metrics.MessagesPublished.WithLabelValues(routingKey).Inc()
	return nil
}

// housekeeping updates the pending gauge and deletes rows nobody needs any more.
// Failures are only logged: the next round tries again.
func (r *Relay) housekeeping(ctx context.Context) {
	var pending int64
	if err := r.Pool.QueryRow(ctx, `SELECT count(*) FROM outbox WHERE published_at IS NULL`).Scan(&pending); err != nil {
		r.warn(ctx, "could not count pending outbox rows", err)
	} else {
		metrics.OutboxPending.Set(float64(pending))
	}
	retention := orDefault(r.Retention, 72*time.Hour)
	if _, err := r.Pool.Exec(ctx, `DELETE FROM outbox WHERE published_at < now() - $1::interval`, retention.String()); err != nil {
		r.warn(ctx, "could not delete old outbox rows", err)
	}
	if !r.Inbox {
		return
	}
	if _, err := r.Pool.Exec(ctx, `DELETE FROM processed_messages WHERE processed_at < now() - interval '14 days'`); err != nil {
		r.warn(ctx, "could not delete old inbox rows", err)
	}
}

// warn logs a housekeeping failure, except the ones caused by shutting down.
func (r *Relay) warn(ctx context.Context, msg string, err error) {
	if ctx.Err() == nil {
		r.Log.WarnContext(ctx, msg, "error", err)
	}
}

func toTable(m map[string]string) map[string]any {
	t := make(map[string]any, len(m))
	for k, v := range m {
		t[k] = v
	}
	return t
}

func orDefault(d, def time.Duration) time.Duration {
	if d == 0 {
		return def
	}
	return d
}
