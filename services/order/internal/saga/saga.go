package saga

import "slices"

// State is what the saga needs to know about an order to make a decision.
type State struct {
	Status             Status
	RefundStatus       RefundStatus
	CancellationReason Reason
}

// Rule is one row of the saga table: when Trigger happens while the order is in
// one of the From statuses (and When holds, if set), apply the rest.
type Rule struct {
	On   Trigger
	From []Status
	// When is an extra condition on the order, for the few rows that need one.
	When func(State) bool
	// To is the new status. Empty keeps the current status.
	To Status
	// Reason is recorded when the rule cancels the order.
	Reason Reason
	// Refund is the new refund status. Empty keeps the current one.
	Refund RefundStatus
	// Step is added to the customer's timeline. Empty adds nothing.
	Step Step
	// Emit lists the messages to publish, in order.
	Emit []Message
}

// notRefunded holds while no refund has been requested for the order.
func notRefunded(s State) bool { return s.RefundStatus == RefundNone }

// refundOutstanding holds until the refund is recorded as done.
func refundOutstanding(s State) bool { return s.RefundStatus != RefundRefunded }

// cancelAndRefund is the emit list of every compensation: tell everyone the
// order is off, then ask the payment service to return the money.
var cancelAndRefund = []Message{EmitStatusChanged, EmitOrderCancelled, EmitRefundRequested}

// Table is the whole saga. Reading it top to bottom tells the story of an order;
// docs/architecture.md has the same table in prose.
var Table = []Rule{
	// Happy path.
	{On: PaymentSucceeded, From: []Status{PendingPayment}, To: Paid, Step: StepPaid,
		Emit: []Message{EmitStatusChanged, EmitOrderPaid}},
	{On: RestaurantAccepted, From: []Status{Paid}, To: Preparing, Step: StepAccepted,
		Emit: []Message{EmitStatusChanged, EmitAssignmentRequested}},
	{On: RestaurantReady, From: []Status{Preparing}, To: ReadyForPickup, Step: StepReady,
		Emit: []Message{EmitStatusChanged}},
	// The courier is stored but the status stays; the event still updates live screens.
	{On: CourierAssigned, From: []Status{Preparing, ReadyForPickup}, Step: StepCourierAssigned,
		Emit: []Message{EmitStatusChanged}},
	// A courier may collect food the kitchen finished without pressing "ready".
	{On: CourierPickedUp, From: []Status{Preparing, ReadyForPickup}, To: PickedUp, Step: StepPickedUp,
		Emit: []Message{EmitStatusChanged}},
	{On: CourierDelivered, From: []Status{PickedUp}, To: Delivered, Step: StepDelivered,
		Emit: []Message{EmitStatusChanged}},

	// Compensations: the order cannot go on after money was taken, so refund it.
	{On: RestaurantRejected, From: []Status{Paid}, To: Cancelled, Reason: ReasonRestaurantRejected,
		Refund: RefundPending, Step: StepCancelled, Emit: cancelAndRefund},
	{On: RestaurantDue, From: []Status{Paid}, To: Cancelled, Reason: ReasonRestaurantTimeout,
		Refund: RefundPending, Step: StepCancelled, Emit: cancelAndRefund},
	{On: NoCourierFound, From: []Status{Preparing, ReadyForPickup}, To: Cancelled, Reason: ReasonNoCourierFound,
		Refund: RefundPending, Step: StepCancelled, Emit: cancelAndRefund},

	// Nobody paid in time: cancel, nothing to give back.
	{On: PaymentDue, From: []Status{PendingPayment}, To: Cancelled, Reason: ReasonPaymentTimeout,
		Step: StepCancelled, Emit: []Message{EmitStatusChanged, EmitOrderCancelled}},

	// The customer changes their mind. Once the restaurant accepted, no rule matches,
	// which the API reports as 409 cannot_cancel.
	{On: CustomerCancel, From: []Status{PendingPayment}, To: Cancelled, Reason: ReasonCustomerCancelled,
		Step: StepCancelled, Emit: []Message{EmitStatusChanged, EmitOrderCancelled}},
	{On: CustomerCancel, From: []Status{Paid}, To: Cancelled, Reason: ReasonCustomerCancelled,
		Refund: RefundPending, Step: StepCancelled, Emit: cancelAndRefund},

	// Late payment: the order was cancelled before payment (timeout or the customer),
	// but the money arrived anyway. Give it back so no money is kept for nothing.
	{On: PaymentSucceeded, From: []Status{Cancelled}, When: notRefunded,
		Refund: RefundPending, Emit: []Message{EmitRefundRequested}},

	// The payment service confirms the money went back.
	{On: PaymentRefunded, From: []Status{Cancelled}, When: refundOutstanding,
		Refund: RefundRefunded, Step: StepRefunded},
}

// Decision is what the service must do for one trigger.
type Decision struct {
	Trigger Trigger
	From    Status
	To      Status
	// Reason is the cancellation reason when this decision cancels the order.
	Reason       Reason
	RefundStatus RefundStatus
	// RefundReason is set when a refund command must be sent.
	RefundReason Reason
	Step         Step
	Emit         []Message
}

// StatusChanged reports whether the decision moves the order to a new status.
func (d Decision) StatusChanged() bool { return d.From != d.To }

// Emits reports whether the decision publishes the given message.
func (d Decision) Emits(m Message) bool { return slices.Contains(d.Emit, m) }

// Decide returns what to do when trigger happens to an order in state s.
// ok is false when the trigger does not fit the current state, for example a
// late "restaurant accepted" after a timeout already cancelled the order. Such
// triggers must be ignored so out-of-order messages never corrupt the order.
func Decide(s State, trigger Trigger) (d Decision, ok bool) {
	for _, rule := range Table {
		if rule.On != trigger || !slices.Contains(rule.From, s.Status) {
			continue
		}
		if rule.When != nil && !rule.When(s) {
			continue
		}
		return rule.apply(s), true
	}
	return Decision{}, false
}

func (r Rule) apply(s State) Decision {
	d := Decision{
		Trigger:      r.On,
		From:         s.Status,
		To:           s.Status,
		RefundStatus: s.RefundStatus,
		Step:         r.Step,
		Emit:         slices.Clone(r.Emit),
	}
	if r.To != "" {
		d.To = r.To
	}
	if r.To == Cancelled {
		d.Reason = r.Reason
	}
	if r.Refund != "" {
		d.RefundStatus = r.Refund
	}
	if d.Emits(EmitRefundRequested) {
		// A refund always carries why the order was cancelled: the reason of this
		// decision, or for a late payment the reason the order was cancelled earlier.
		d.RefundReason = d.Reason
		if d.RefundReason == ReasonNone {
			d.RefundReason = s.CancellationReason
		}
		if d.RefundReason == ReasonNone {
			d.RefundReason = ReasonPaymentTimeout
		}
	}
	return d
}
