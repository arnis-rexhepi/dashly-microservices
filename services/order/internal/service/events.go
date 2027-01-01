package service

import (
	"time"

	"dashly/contracts"
	"dashly/kit/outbox"
	"dashly/order/internal/domain"
	"dashly/order/internal/saga"
)

// eventsFor builds the messages a decision asks for, from the updated order.
func eventsFor(o *domain.Order, d saga.Decision, at time.Time) []outbox.Event {
	events := make([]outbox.Event, 0, len(d.Emit))
	for _, m := range d.Emit {
		var data any
		switch m {
		case saga.EmitStatusChanged:
			data = statusChanged(o, d.From, at)
		case saga.EmitOrderPaid:
			data = orderPaid(o)
		case saga.EmitOrderCancelled:
			data = contracts.OrderCancelledV1{
				OrderID: o.ID, CustomerID: o.CustomerID, RestaurantID: o.RestaurantID,
				Reason: string(o.CancellationReason), RefundRequired: d.Emits(saga.EmitRefundRequested),
			}
		case saga.EmitRefundRequested:
			data = contracts.PaymentRefundRequestedV1{OrderID: o.ID, Reason: string(d.RefundReason)}
		case saga.EmitAssignmentRequested:
			data = assignmentRequested(o)
		}
		events = append(events, outbox.Event{Type: string(m), Data: data, CorrelationID: o.ID})
	}
	return events
}

func orderCreated(o *domain.Order) outbox.Event {
	return outbox.Event{Type: contracts.OrderCreated, CorrelationID: o.ID, Data: contracts.OrderCreatedV1{
		OrderID: o.ID, CustomerID: o.CustomerID, RestaurantID: o.RestaurantID, RestaurantName: o.RestaurantName,
		Items: lineItems(o.Items), Subtotal: o.Subtotal, DeliveryFee: o.DeliveryFee, ServiceFee: o.ServiceFee,
		Discount: o.Discount, Total: o.Total, Currency: o.Currency,
		DeliveryAddress: o.DeliveryAddress, PickupAddress: o.PickupAddress, PaymentDueAt: o.PaymentDueAt,
	}}
}

func statusChanged(o *domain.Order, previous saga.Status, at time.Time) contracts.OrderStatusChangedV1 {
	ev := contracts.OrderStatusChangedV1{
		OrderID: o.ID, CustomerID: o.CustomerID, RestaurantID: o.RestaurantID,
		Status: string(o.Status), PreviousStatus: string(previous), ChangedAt: at,
		EstimatedDeliveryAt: o.EstimatedDeliveryAt, CancellationReason: string(o.CancellationReason),
	}
	if o.Courier != nil {
		ev.CourierID = o.Courier.ID
	}
	return ev
}

func orderPaid(o *domain.Order) contracts.OrderPaidV1 {
	ev := contracts.OrderPaidV1{
		OrderID: o.ID, CustomerID: o.CustomerID, CustomerName: o.CustomerName, RestaurantID: o.RestaurantID,
		Items: lineItems(o.Items), Total: o.Total, Currency: o.Currency,
		DeliveryAddress: o.DeliveryAddress, PlacedAt: o.CreatedAt,
	}
	if o.RespondBy != nil {
		ev.RespondBy = *o.RespondBy
	}
	return ev
}

// assignmentRequested asks for a courier from the restaurant to the customer.
func assignmentRequested(o *domain.Order) contracts.DeliveryAssignmentRequestedV1 {
	ev := contracts.DeliveryAssignmentRequestedV1{
		OrderID: o.ID, CustomerID: o.CustomerID, RestaurantID: o.RestaurantID, RestaurantName: o.RestaurantName,
		Pickup: o.PickupAddress, Dropoff: o.DeliveryAddress, OrderTotal: o.Total, Currency: o.Currency,
	}
	if o.ReadyBy != nil {
		ev.ReadyBy = *o.ReadyBy
	}
	return ev
}

func lineItems(items []domain.Item) []contracts.LineItem {
	out := make([]contracts.LineItem, len(items))
	for i, it := range items {
		out[i] = contracts.LineItem{
			MenuItemID: it.MenuItemID, Name: it.Name, Quantity: it.Quantity, UnitPrice: it.UnitPrice, Notes: it.Notes,
		}
	}
	return out
}
