package saga

import (
	"fmt"
	"slices"
	"testing"
)

// allTriggers is every trigger the saga knows, used for the exhaustive checks.
var allTriggers = []Trigger{
	PaymentSucceeded, PaymentRefunded, RestaurantAccepted, RestaurantRejected, RestaurantReady,
	CourierAssigned, NoCourierFound, CourierPickedUp, CourierDelivered, PaymentDue, RestaurantDue, CustomerCancel,
}

type want struct {
	to           Status
	reason       Reason
	refund       RefundStatus
	refundReason Reason
	step         Step
	emit         []Message
}

type row struct {
	name    string
	state   State
	trigger Trigger
	want    want
}

func st(s Status) State { return State{Status: s, RefundStatus: RefundNone} }

var (
	cancelEmits = []Message{EmitStatusChanged, EmitOrderCancelled, EmitRefundRequested}
	// expected repeats docs/architecture.md "The order saga" row by row, written
	// independently of Table so a wrong edit to the table fails here.
	expected = []row{
		{"payment succeeded → paid", st(PendingPayment), PaymentSucceeded,
			want{to: Paid, refund: RefundNone, step: StepPaid, emit: []Message{EmitStatusChanged, EmitOrderPaid}}},
		{"restaurant accepted → preparing", st(Paid), RestaurantAccepted,
			want{to: Preparing, refund: RefundNone, step: StepAccepted, emit: []Message{EmitStatusChanged, EmitAssignmentRequested}}},
		{"restaurant rejected → cancelled + refund", st(Paid), RestaurantRejected,
			want{to: Cancelled, reason: ReasonRestaurantRejected, refund: RefundPending, refundReason: ReasonRestaurantRejected, step: StepCancelled, emit: cancelEmits}},
		{"restaurant ready → ready for pickup", st(Preparing), RestaurantReady,
			want{to: ReadyForPickup, refund: RefundNone, step: StepReady, emit: []Message{EmitStatusChanged}}},
		{"courier assigned while preparing keeps status", st(Preparing), CourierAssigned,
			want{to: Preparing, refund: RefundNone, step: StepCourierAssigned, emit: []Message{EmitStatusChanged}}},
		{"courier assigned while ready keeps status", st(ReadyForPickup), CourierAssigned,
			want{to: ReadyForPickup, refund: RefundNone, step: StepCourierAssigned, emit: []Message{EmitStatusChanged}}},
		{"no courier while preparing → cancelled + refund", st(Preparing), NoCourierFound,
			want{to: Cancelled, reason: ReasonNoCourierFound, refund: RefundPending, refundReason: ReasonNoCourierFound, step: StepCancelled, emit: cancelEmits}},
		{"no courier while ready → cancelled + refund", st(ReadyForPickup), NoCourierFound,
			want{to: Cancelled, reason: ReasonNoCourierFound, refund: RefundPending, refundReason: ReasonNoCourierFound, step: StepCancelled, emit: cancelEmits}},
		{"picked up from preparing", st(Preparing), CourierPickedUp,
			want{to: PickedUp, refund: RefundNone, step: StepPickedUp, emit: []Message{EmitStatusChanged}}},
		{"picked up from ready", st(ReadyForPickup), CourierPickedUp,
			want{to: PickedUp, refund: RefundNone, step: StepPickedUp, emit: []Message{EmitStatusChanged}}},
		{"delivered", st(PickedUp), CourierDelivered,
			want{to: Delivered, refund: RefundNone, step: StepDelivered, emit: []Message{EmitStatusChanged}}},
		{"refund confirmed", State{Status: Cancelled, RefundStatus: RefundPending, CancellationReason: ReasonRestaurantRejected}, PaymentRefunded,
			want{to: Cancelled, refund: RefundRefunded, step: StepRefunded}},
		{"payment timer → cancelled without refund", st(PendingPayment), PaymentDue,
			want{to: Cancelled, reason: ReasonPaymentTimeout, refund: RefundNone, step: StepCancelled, emit: []Message{EmitStatusChanged, EmitOrderCancelled}}},
		{"restaurant timer → cancelled + refund", st(Paid), RestaurantDue,
			want{to: Cancelled, reason: ReasonRestaurantTimeout, refund: RefundPending, refundReason: ReasonRestaurantTimeout, step: StepCancelled, emit: cancelEmits}},
		{"customer cancels before paying", st(PendingPayment), CustomerCancel,
			want{to: Cancelled, reason: ReasonCustomerCancelled, refund: RefundNone, step: StepCancelled, emit: []Message{EmitStatusChanged, EmitOrderCancelled}}},
		{"customer cancels after paying → refund", st(Paid), CustomerCancel,
			want{to: Cancelled, reason: ReasonCustomerCancelled, refund: RefundPending, refundReason: ReasonCustomerCancelled, step: StepCancelled, emit: cancelEmits}},
		{"late payment after payment timeout → refund", State{Status: Cancelled, RefundStatus: RefundNone, CancellationReason: ReasonPaymentTimeout}, PaymentSucceeded,
			want{to: Cancelled, refund: RefundPending, refundReason: ReasonPaymentTimeout, emit: []Message{EmitRefundRequested}}},
		{"late payment after customer cancel → refund", State{Status: Cancelled, RefundStatus: RefundNone, CancellationReason: ReasonCustomerCancelled}, PaymentSucceeded,
			want{to: Cancelled, refund: RefundPending, refundReason: ReasonCustomerCancelled, emit: []Message{EmitRefundRequested}}},
	}
)

func TestEverySagaRow(t *testing.T) {
	for _, tc := range expected {
		t.Run(tc.name, func(t *testing.T) {
			d, ok := Decide(tc.state, tc.trigger)
			if !ok {
				t.Fatalf("Decide(%s, %s) ignored the trigger", tc.state.Status, tc.trigger)
			}
			got := want{to: d.To, reason: d.Reason, refund: d.RefundStatus, refundReason: d.RefundReason, step: d.Step, emit: d.Emit}
			if got.to != tc.want.to || got.reason != tc.want.reason || got.refund != tc.want.refund ||
				got.refundReason != tc.want.refundReason || got.step != tc.want.step || !slices.Equal(got.emit, tc.want.emit) {
				t.Fatalf("got  %+v\nwant %+v", got, tc.want)
			}
			if d.From != tc.state.Status || d.Trigger != tc.trigger {
				t.Fatalf("decision does not record where it came from: %+v", d)
			}
		})
	}
}

// Every status × trigger pair that is not a row above must be ignored, so a
// late, duplicated or out-of-order message can never move an order.
func TestTriggersThatDoNotFitAreIgnored(t *testing.T) {
	for _, s := range Statuses {
		for _, refund := range []RefundStatus{RefundNone, RefundPending, RefundRefunded} {
			for _, trig := range allTriggers {
				state := State{Status: s, RefundStatus: refund, CancellationReason: ReasonPaymentTimeout}
				if isExpected(state, trig) {
					continue
				}
				t.Run(fmt.Sprintf("%s/%s/%s", s, refund, trig), func(t *testing.T) {
					if d, ok := Decide(state, trig); ok {
						t.Fatalf("expected the trigger to be ignored, got %+v", d)
					}
				})
			}
		}
	}
}

func isExpected(s State, trig Trigger) bool {
	for _, tc := range expected {
		if tc.trigger != trig || tc.state.Status != s.Status {
			continue
		}
		// The two rows guarded by the refund status only fit some refund states.
		switch trig {
		case PaymentSucceeded:
			if s.Status == Cancelled {
				return s.RefundStatus == RefundNone
			}
		case PaymentRefunded:
			return s.RefundStatus != RefundRefunded
		}
		return true
	}
	return false
}

func TestOutOfOrderExamples(t *testing.T) {
	cases := []struct {
		name    string
		state   State
		trigger Trigger
	}{
		{"accepted after the restaurant timer cancelled", State{Status: Cancelled, RefundStatus: RefundPending, CancellationReason: ReasonRestaurantTimeout}, RestaurantAccepted},
		{"payment succeeded twice", st(Paid), PaymentSucceeded},
		{"late payment when a refund is already on its way", State{Status: Cancelled, RefundStatus: RefundPending, CancellationReason: ReasonRestaurantRejected}, PaymentSucceeded},
		{"refund confirmed twice", State{Status: Cancelled, RefundStatus: RefundRefunded}, PaymentRefunded},
		{"ready after the courier already picked up", st(PickedUp), RestaurantReady},
		{"delivered before picked up", st(Preparing), CourierDelivered},
		{"no courier after pickup", st(PickedUp), NoCourierFound},
		{"payment timer after payment", st(Paid), PaymentDue},
		{"restaurant timer after acceptance", st(Preparing), RestaurantDue},
		{"customer cancels once preparing", st(Preparing), CustomerCancel},
		{"customer cancels twice", State{Status: Cancelled, RefundStatus: RefundNone, CancellationReason: ReasonCustomerCancelled}, CustomerCancel},
		{"anything after delivery", st(Delivered), RestaurantRejected},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, ok := Decide(tc.state, tc.trigger); ok {
				t.Fatal("expected the trigger to be ignored")
			}
		})
	}
}

func TestInvariants(t *testing.T) {
	for i, rule := range Table {
		t.Run(fmt.Sprintf("rule %d %s", i, rule.On), func(t *testing.T) {
			moves := rule.To != "" && !slices.Contains(rule.From, rule.To)
			if moves != slices.Contains(rule.Emit, EmitStatusChanged) && rule.On != CourierAssigned {
				t.Fatal("a rule must emit order.status_changed exactly when it changes the status")
			}
			if (rule.To == Cancelled) != slices.Contains(rule.Emit, EmitOrderCancelled) {
				t.Fatal("every cancellation must emit order.cancelled, and nothing else may")
			}
			if (rule.To == Cancelled) != (rule.Reason != ReasonNone) {
				t.Fatal("a cancellation needs a reason, and only a cancellation has one")
			}
			if slices.Contains(rule.Emit, EmitRefundRequested) != (rule.Refund == RefundPending) {
				t.Fatal("a refund command and a pending refund status must go together")
			}
			for _, from := range rule.From {
				if from == Delivered {
					t.Fatal("a delivered order is final")
				}
			}
		})
	}
}

func TestTransitionsMatchTheDiagram(t *testing.T) {
	want := map[Status][]Status{
		PendingPayment: {Paid, Cancelled},
		Paid:           {Preparing, Cancelled},
		Preparing:      {ReadyForPickup, PickedUp, Cancelled},
		ReadyForPickup: {PickedUp, Cancelled},
		PickedUp:       {Delivered},
	}
	got := transitions()
	if len(got) != len(want) {
		t.Fatalf("got transitions from %d statuses, want %d: %v", len(got), len(want), got)
	}
	for from, tos := range want {
		g := slices.Clone(got[from])
		w := slices.Clone(tos)
		slices.Sort(g)
		slices.Sort(w)
		if !slices.Equal(g, w) {
			t.Errorf("from %s: got %v, want %v", from, g, w)
		}
	}
}

func TestDecideDoesNotShareEmitSlices(t *testing.T) {
	d, _ := Decide(st(Paid), RestaurantRejected)
	d.Emit[0] = "changed"
	again, _ := Decide(st(Paid), RestaurantRejected)
	if again.Emit[0] != EmitStatusChanged {
		t.Fatal("changing one decision leaked into the table")
	}
}

func TestStatusValid(t *testing.T) {
	if !Paid.Valid() || Status("shipped").Valid() {
		t.Fatal("Valid gives the wrong answer")
	}
}

// transitions lists, for each status, the statuses the table can move it to.
// It is derived from Table, so the diagram check below tests the real rules.
func transitions() map[Status][]Status {
	out := map[Status][]Status{}
	for _, rule := range Table {
		if rule.To == "" {
			continue
		}
		for _, from := range rule.From {
			if !slices.Contains(out[from], rule.To) {
				out[from] = append(out[from], rule.To)
			}
		}
	}
	return out
}
