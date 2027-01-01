package domain

import (
	"testing"
	"time"

	"dashly/order/internal/saga"
)

func TestApplyRecordsTheDecision(t *testing.T) {
	at := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	o := &Order{Status: saga.Paid, RefundStatus: saga.RefundNone}
	d, ok := saga.Decide(o.State(), saga.RestaurantRejected)
	if !ok {
		t.Fatal("rejection of a paid order must be accepted")
	}
	o.Apply(d, at)
	if o.Status != saga.Cancelled || o.CancellationReason != saga.ReasonRestaurantRejected ||
		o.RefundStatus != saga.RefundPending || !o.UpdatedAt.Equal(at) {
		t.Fatalf("decision not applied: %+v", o)
	}
	if len(o.Timeline) != 1 || o.Timeline[0].Step != saga.StepCancelled {
		t.Fatalf("timeline not updated: %+v", o.Timeline)
	}
}

func TestAddStepKeepsEachStepOnce(t *testing.T) {
	o := &Order{}
	first := time.Now()
	o.AddStep(saga.StepPaid, first)
	o.AddStep(saga.StepPaid, first.Add(time.Minute))
	if len(o.Timeline) != 1 || !o.Timeline[0].At.Equal(first) {
		t.Fatalf("a repeated step changed the timeline: %+v", o.Timeline)
	}
}
