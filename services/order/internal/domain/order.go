// Package domain holds the Order the service stores and serves.
package domain

import (
	"slices"
	"time"

	"dashly/contracts"
	"dashly/order/internal/saga"
)

// Item is one priced line of an order, frozen at the moment the order was placed.
type Item struct {
	MenuItemID string `json:"menuItemId"`
	Name       string `json:"name"`
	Quantity   int    `json:"quantity"`
	UnitPrice  int64  `json:"unitPrice"`
	LineTotal  int64  `json:"lineTotal"`
	Notes      string `json:"notes,omitempty"`
}

// Courier is who delivers the order.
type Courier struct {
	ID      string
	Name    string
	Vehicle string
}

// TimelineEntry records when the order reached a step.
type TimelineEntry struct {
	Step saga.Step `json:"step"`
	At   time.Time `json:"at"`
}

// Order is a customer's order and everything the saga knows about it.
type Order struct {
	ID             string
	CustomerID     string
	CustomerName   string
	RestaurantID   string
	RestaurantName string
	Status         saga.Status

	Items       []Item
	Subtotal    int64
	DeliveryFee int64
	ServiceFee  int64
	Discount    int64
	Total       int64
	Currency    string
	PromoCode   string

	DeliveryAddress contracts.Address
	PickupAddress   contracts.Address

	Courier             *Courier
	EstimatedDeliveryAt *time.Time
	// PaymentDueAt is when an unpaid order is cancelled.
	PaymentDueAt time.Time
	// RespondBy is when a paid order the restaurant ignored is cancelled.
	RespondBy *time.Time
	// ReadyBy is when the restaurant expects the food to be ready.
	ReadyBy *time.Time

	CancellationReason saga.Reason
	RefundStatus       saga.RefundStatus
	Timeline           []TimelineEntry

	CreatedAt time.Time
	UpdatedAt time.Time
}

// State is the part of the order the saga decides on.
func (o *Order) State() saga.State {
	return saga.State{Status: o.Status, RefundStatus: o.RefundStatus, CancellationReason: o.CancellationReason}
}

// Apply records a saga decision on the order.
func (o *Order) Apply(d saga.Decision, at time.Time) {
	o.Status = d.To
	if d.Reason != saga.ReasonNone {
		o.CancellationReason = d.Reason
	}
	o.RefundStatus = d.RefundStatus
	if d.Step != saga.StepNone {
		o.AddStep(d.Step, at)
	}
	o.UpdatedAt = at
}

// AddStep appends a timeline step. Each step appears at most once, so a
// repeated message cannot add the same step twice.
func (o *Order) AddStep(step saga.Step, at time.Time) {
	if slices.ContainsFunc(o.Timeline, func(e TimelineEntry) bool { return e.Step == step }) {
		return
	}
	o.Timeline = append(o.Timeline, TimelineEntry{Step: step, At: at})
}
