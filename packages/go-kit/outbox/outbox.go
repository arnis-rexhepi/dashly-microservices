// Package outbox makes "change the database and publish an event" atomic.
//
// Writing to Postgres and publishing to RabbitMQ are two systems; if the service
// crashes between them, one happens without the other. Instead, the event is
// inserted into an outbox table in the same transaction as the business change.
// A relay then publishes outbox rows and marks them sent. Delivery is
// at-least-once, so consumers use the inbox (ProcessOnce) to ignore repeats.
package outbox

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"go.opentelemetry.io/otel"

	"dashly/contracts"
	"dashly/kit/logx"
	"dashly/kit/messaging"
)

// schemaFiles holds the outbox and inbox tables. They are the one definition every
// Go service uses; db.Migrate applies them before the service's own migrations.
//
//go:embed schema/outbox/*.sql schema/inbox/*.sql
var schemaFiles embed.FS

// Schema creates the outbox table. Every service that publishes events passes it to db.Migrate.
var Schema = subFS("schema/outbox")

// InboxSchema creates the processed_messages table that ProcessOnce writes to.
// Every service that consumes messages passes it to db.Migrate as well.
var InboxSchema = subFS("schema/inbox")

func subFS(dir string) fs.FS {
	sub, err := fs.Sub(schemaFiles, dir)
	if err != nil {
		// The folders are embedded at compile time, so this only fails if they are renamed.
		panic(err)
	}
	return sub
}

// Event is a message to publish once the surrounding transaction commits.
type Event struct {
	Type          string
	Data          any
	CorrelationID string
	// Version defaults to 1.
	Version int
}

// Writer adds events to the outbox, checking each against its schema first so a
// broken event fails the request instead of poisoning other services.
type Writer struct {
	source    string
	validator *contracts.Validator
	now       func() time.Time
}

// NewWriter creates a writer that stamps events with the service name.
func NewWriter(source string, validator *contracts.Validator) *Writer {
	return &Writer{source: source, validator: validator, now: time.Now}
}

// Enqueue stores the event in the outbox inside tx.
func (w *Writer) Enqueue(ctx context.Context, tx pgx.Tx, ev Event) error {
	version := ev.Version
	if version == 0 {
		version = 1
	}
	if err := w.validator.ValidateData(ev.Type, version, ev.Data); err != nil {
		return fmt.Errorf("event %s breaks its contract: %w", ev.Type, err)
	}
	data, err := json.Marshal(ev.Data)
	if err != nil {
		return err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return err
	}
	env := contracts.Envelope{
		ID:            id.String(),
		Type:          ev.Type,
		Version:       version,
		Source:        w.source,
		OccurredAt:    w.now().UTC(),
		CorrelationID: ev.CorrelationID,
		Data:          data,
	}
	payload, err := json.Marshal(env)
	if err != nil {
		return err
	}

	// Remember the current trace and request id so the relay can continue the
	// same trace when it publishes later, from a different goroutine.
	headers := messaging.HeaderCarrier{}
	otel.GetTextMapPropagator().Inject(ctx, headers)
	if rid := logx.RequestID(ctx); rid != "" {
		headers[messaging.HeaderRequestID] = rid
	}
	headerJSON, err := json.Marshal(headers)
	if err != nil {
		return err
	}

	_, err = tx.Exec(ctx,
		`INSERT INTO outbox (id, routing_key, payload, headers) VALUES ($1, $2, $3, $4)`,
		env.ID, env.RoutingKey(), payload, headerJSON)
	return err
}

// ProcessOnce records that consumer handled messageID, inside tx. It returns false
// when the message was handled before, so the caller can skip it. Because the
// record commits together with the handler's own changes, a crash can never leave
// one without the other.
func ProcessOnce(ctx context.Context, tx pgx.Tx, consumer, messageID string) (bool, error) {
	tag, err := tx.Exec(ctx,
		`INSERT INTO processed_messages (consumer, message_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
		consumer, messageID)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}
