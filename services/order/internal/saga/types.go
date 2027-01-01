// Package saga is the order state machine. It is pure: given where an order is
// and what just happened, it decides the next status and which messages to send.
// The service layer does the I/O (locking the row, saving, writing the outbox).
package saga

// Status is where an order is in its life.
type Status string

// Order statuses, in the order a successful order passes through them.
const (
	PendingPayment Status = "pending_payment"
	Paid           Status = "paid"
	Preparing      Status = "preparing"
	ReadyForPickup Status = "ready_for_pickup"
	PickedUp       Status = "picked_up"
	Delivered      Status = "delivered"
	Cancelled      Status = "cancelled"
)

// Statuses lists every status, for validation and reporting.
var Statuses = []Status{PendingPayment, Paid, Preparing, ReadyForPickup, PickedUp, Delivered, Cancelled}

// Valid reports whether s is a known status.
func (s Status) Valid() bool {
	for _, known := range Statuses {
		if s == known {
			return true
		}
	}
	return false
}

// Reason explains why an order was cancelled. The values match the shared event schemas.
type Reason string

// Cancellation reasons.
const (
	ReasonNone               Reason = ""
	ReasonPaymentTimeout     Reason = "payment_timeout"
	ReasonCustomerCancelled  Reason = "customer_cancelled"
	ReasonRestaurantRejected Reason = "restaurant_rejected"
	ReasonRestaurantTimeout  Reason = "restaurant_timeout"
	ReasonNoCourierFound     Reason = "no_courier_found"
)

// RefundStatus tracks the money of a cancelled order that was already paid.
type RefundStatus string

// Refund statuses.
const (
	RefundNone     RefundStatus = "none"
	RefundPending  RefundStatus = "pending"
	RefundRefunded RefundStatus = "refunded"
)

// Step is one entry of the timeline the customer sees on the tracking page.
type Step string

// Timeline steps.
const (
	StepNone            Step = ""
	StepPlaced          Step = "placed"
	StepPaid            Step = "paid"
	StepAccepted        Step = "accepted"
	StepCourierAssigned Step = "courier_assigned"
	StepReady           Step = "ready"
	StepPickedUp        Step = "picked_up"
	StepDelivered       Step = "delivered"
	StepCancelled       Step = "cancelled"
	StepRefunded        Step = "refunded"
)

// Trigger is something that happened to an order: a message from another
// service, a saga timer firing, or the customer pressing cancel.
type Trigger string

// Triggers. Message triggers are named after the message type they come from.
const (
	PaymentSucceeded   Trigger = "payment.succeeded"
	PaymentRefunded    Trigger = "payment.refunded"
	RestaurantAccepted Trigger = "restaurant.order_accepted"
	RestaurantRejected Trigger = "restaurant.order_rejected"
	RestaurantReady    Trigger = "restaurant.order_ready"
	CourierAssigned    Trigger = "delivery.courier_assigned"
	NoCourierFound     Trigger = "delivery.no_courier_found"
	CourierPickedUp    Trigger = "delivery.picked_up"
	CourierDelivered   Trigger = "delivery.delivered"
	PaymentDue         Trigger = "timer.payment_due"
	RestaurantDue      Trigger = "timer.restaurant_response_due"
	CustomerCancel     Trigger = "customer.cancel"
)

// Message is a kind of message the saga asks the service to publish.
type Message string

// Messages the order service publishes. The values are the contract event types.
const (
	EmitStatusChanged       Message = "order.status_changed"
	EmitOrderPaid           Message = "order.paid"
	EmitOrderCancelled      Message = "order.cancelled"
	EmitRefundRequested     Message = "payment.refund_requested"
	EmitAssignmentRequested Message = "delivery.assignment_requested"
)
