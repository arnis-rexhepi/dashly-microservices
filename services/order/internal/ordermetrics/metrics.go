// Package ordermetrics defines the order service's business metrics. They are
// registered next to the shared HTTP and messaging metrics on /metrics.
package ordermetrics

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"

	"dashly/kit/metrics"
	"dashly/order/internal/saga"
)

var (
	// OrdersCreated counts orders placed by customers.
	OrdersCreated = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "dashly_orders_created_total",
		Help: "Orders placed by customers.",
	})

	// StatusTransitions counts orders entering each status.
	StatusTransitions = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "dashly_order_status_transitions_total",
		Help: "Order status changes, by the status entered.",
	}, []string{"to"})

	// Compensations counts refunds the saga requested, by why the order failed.
	Compensations = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "dashly_saga_compensations_total",
		Help: "Saga compensations (refund requests), by cancellation reason.",
	}, []string{"reason"})

	// DeliveryDuration measures the time from placing an order to its delivery.
	DeliveryDuration = prometheus.NewHistogram(prometheus.HistogramOpts{
		Name:    "dashly_order_delivery_duration_seconds",
		Help:    "Time from order placed to delivered.",
		Buckets: []float64{600, 900, 1200, 1500, 1800, 2400, 3000, 3600, 5400},
	})
)

func init() {
	metrics.Registry.MustRegister(OrdersCreated, StatusTransitions, Compensations, DeliveryDuration)
}

// RecordDecision updates the metrics for a saga decision that was committed.
// placedAt and at are used for the delivery duration.
func RecordDecision(d saga.Decision, placedAt, at time.Time) {
	if d.StatusChanged() {
		StatusTransitions.WithLabelValues(string(d.To)).Inc()
	}
	if d.Emits(saga.EmitRefundRequested) {
		Compensations.WithLabelValues(string(d.RefundReason)).Inc()
	}
	if d.To == saga.Delivered && d.StatusChanged() {
		DeliveryDuration.Observe(at.Sub(placedAt).Seconds())
	}
}

// RecordCreated updates the metrics for a newly placed order.
func RecordCreated() {
	OrdersCreated.Inc()
	StatusTransitions.WithLabelValues(string(saga.PendingPayment)).Inc()
}
