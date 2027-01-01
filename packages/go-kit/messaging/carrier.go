package messaging

import (
	amqp "github.com/rabbitmq/amqp091-go"
)

// HeaderCarrier lets OpenTelemetry read and write trace context in AMQP headers,
// so a trace continues from the publisher into the consumer.
type HeaderCarrier amqp.Table

// Get returns a header as a string.
func (c HeaderCarrier) Get(key string) string {
	v, _ := c[key].(string)
	return v
}

// Set stores a header.
func (c HeaderCarrier) Set(key, value string) { c[key] = value }

// Keys lists the header names.
func (c HeaderCarrier) Keys() []string {
	keys := make([]string, 0, len(c))
	for k := range c {
		keys = append(keys, k)
	}
	return keys
}
