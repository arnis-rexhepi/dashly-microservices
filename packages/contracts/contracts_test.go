package contracts

import (
	"encoding/json"
	"io/fs"
	"strings"
	"testing"
)

func TestEveryExampleMatchesItsSchema(t *testing.T) {
	v, err := NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	entries, err := fs.ReadDir(files, "examples")
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) == 0 {
		t.Fatal("no examples embedded")
	}
	for _, e := range entries {
		raw, _ := files.ReadFile("examples/" + e.Name())
		if _, err := v.Validate(raw); err != nil {
			t.Errorf("%s: %v", e.Name(), err)
		}
	}
}

func TestRejectsBadData(t *testing.T) {
	v, err := NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := Example(OrderCancelled)
	broken := strings.Replace(string(raw), `"restaurant_rejected"`, `"bored"`, 1)
	if _, err := v.Validate([]byte(broken)); err == nil {
		t.Fatal("expected an invalid reason to be rejected")
	}
}

func TestStructsRoundTripExamples(t *testing.T) {
	v, err := NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	cases := map[string]any{
		OrderCreated:                &OrderCreatedV1{},
		OrderPaid:                   &OrderPaidV1{},
		OrderStatusChanged:          &OrderStatusChangedV1{},
		OrderCancelled:              &OrderCancelledV1{},
		PaymentRefundRequested:      &PaymentRefundRequestedV1{},
		DeliveryAssignmentRequested: &DeliveryAssignmentRequestedV1{},
		PaymentSucceeded:            &PaymentSucceededV1{},
		PaymentRefunded:             &PaymentRefundedV1{},
		RestaurantOrderAccepted:     &RestaurantOrderAcceptedV1{},
		RestaurantOrderRejected:     &RestaurantOrderRejectedV1{},
		RestaurantOrderReady:        &RestaurantOrderReadyV1{},
		DeliveryCourierAssigned:     &DeliveryCourierAssignedV1{},
		DeliveryNoCourierFound:      &DeliveryNoCourierFoundV1{},
		DeliveryPickedUp:            &DeliveryPickedUpV1{},
		DeliveryDelivered:           &DeliveryDeliveredV1{},
		UserRegistered:              &UserRegisteredV1{},
	}
	for name, target := range cases {
		raw, err := Example(name)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		var env Envelope
		if err := json.Unmarshal(raw, &env); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(env.Data, target); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		// Re-encoding the Go struct must still satisfy the schema, which proves the
		// struct does not drop or rename required fields.
		if err := v.ValidateData(name, 1, target); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}
