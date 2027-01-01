package messaging

import (
	"errors"
	"fmt"
	"testing"

	amqp "github.com/rabbitmq/amqp091-go"
)

func TestRetryCountReadsAnyIntegerType(t *testing.T) {
	for _, v := range []any{int32(2), int64(2), 2} {
		if got := retryCount(amqp.Table{HeaderRetryCount: v}); got != 2 {
			t.Fatalf("%T: got %d", v, got)
		}
	}
	if retryCount(amqp.Table{}) != 0 {
		t.Fatal("missing header should mean first attempt")
	}
}

func TestPermanentSurvivesWrapping(t *testing.T) {
	err := fmt.Errorf("handler: %w", Permanent(errors.New("order not found")))
	if !isPermanent(err) {
		t.Fatal("wrapped permanent error was not detected")
	}
	if isPermanent(errors.New("timeout")) {
		t.Fatal("plain error must be retried")
	}
}

func TestCopyHeadersDropsBrokerBookkeeping(t *testing.T) {
	out := copyHeaders(amqp.Table{"traceparent": "x", "x-death": []any{}, "x-first-death-queue": "q"})
	if _, ok := out["x-death"]; ok {
		t.Fatal("x-death should be dropped")
	}
	if out["traceparent"] != "x" {
		t.Fatal("trace header must be kept")
	}
}

func TestQueueNames(t *testing.T) {
	if RetryQueue("order.events", 2) != "order.events.retry.2" || DeadLetterQueue("order.events") != "order.events.dlq" {
		t.Fatal("unexpected queue names")
	}
}
