// Package metrics defines the Prometheus metrics every Go service exposes on /metrics.
// The names match the Node and Python services so one Grafana dashboard covers all.
package metrics

import (
	"net/http"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

// Registry holds every metric of this process.
var Registry = prometheus.NewRegistry()

var (
	// HTTPDuration measures how long HTTP requests take, by route and status.
	HTTPDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "http_server_request_duration_seconds",
		Help:    "Duration of HTTP requests handled by this service.",
		Buckets: []float64{.005, .01, .025, .05, .1, .25, .5, 1, 2.5, 5},
	}, []string{"method", "route", "status"})

	// MessagesConsumed counts handled messages by outcome:
	// success, duplicate, retry, dead_letter or invalid.
	MessagesConsumed = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "dashly_messages_consumed_total",
		Help: "Messages taken from RabbitMQ, by routing key and outcome.",
	}, []string{"routing_key", "outcome"})

	// MessageHandleDuration measures how long message handlers take.
	MessageHandleDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "dashly_message_handle_duration_seconds",
		Help:    "Time spent handling one message.",
		Buckets: []float64{.005, .01, .025, .05, .1, .25, .5, 1, 2.5},
	}, []string{"routing_key"})

	// MessagesPublished counts messages sent to RabbitMQ.
	MessagesPublished = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "dashly_messages_published_total",
		Help: "Messages published to RabbitMQ, by routing key.",
	}, []string{"routing_key"})

	// OutboxPending is the number of outbox rows not yet published.
	OutboxPending = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "dashly_outbox_pending",
		Help: "Events written to the outbox but not yet published.",
	})
)

func init() {
	Registry.MustRegister(
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
		HTTPDuration, MessagesConsumed, MessageHandleDuration, MessagesPublished, OutboxPending,
	)
}

// Handler serves the metrics in the Prometheus text format.
func Handler() http.Handler {
	return promhttp.HandlerFor(Registry, promhttp.HandlerOpts{Registry: Registry})
}
