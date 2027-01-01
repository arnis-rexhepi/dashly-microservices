package service

import (
	"encoding/json"
	"io"
	"log/slog"
	"testing"
	"time"

	"dashly/contracts"
	"dashly/order/internal/domain"
	"dashly/order/internal/saga"
)

func newValidator(t *testing.T) *contracts.Validator {
	t.Helper()
	v, err := contracts.NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// sampleOrder is a fully filled order, as it looks once the saga stored everything.
func sampleOrder(status saga.Status) domain.Order {
	at := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	respondBy, readyBy, eta := at.Add(5*time.Minute), at.Add(20*time.Minute), at.Add(35*time.Minute)
	return domain.Order{
		ID: "0f8fad5b-d9cb-469f-a165-70867728950e", CustomerID: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
		CustomerName: "Arta Krasniqi", RestaurantID: "a3bb189e-8bf9-4888-9912-ace4e6543002", RestaurantName: "Qebaptore te Sheshi",
		Status: status,
		Items: []domain.Item{{MenuItemID: "9b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b", Name: "Qebapa, 10 pieces",
			Quantity: 2, UnitPrice: 400, LineTotal: 800, Notes: "No onions"}},
		Subtotal: 800, DeliveryFee: 100, ServiceFee: 40, Total: 940, Currency: "EUR",
		DeliveryAddress:     contracts.Address{Line: "Rr. Fehmi Agani 20, Prishtinë", Location: contracts.GeoPoint{Lat: 42.6571, Lng: 21.1607}, Notes: "Ring twice"},
		PickupAddress:       contracts.Address{Line: "Rr. Garibaldi 8, Prishtinë", Location: contracts.GeoPoint{Lat: 42.6608, Lng: 21.1641}},
		Courier:             &domain.Courier{ID: "16fd2706-8baf-433b-82eb-8c7fada847da", Name: "Arben B.", Vehicle: "scooter"},
		EstimatedDeliveryAt: &eta, PaymentDueAt: at.Add(15 * time.Minute), RespondBy: &respondBy, ReadyBy: &readyBy,
		RefundStatus: saga.RefundNone, CancellationReason: saga.ReasonPaymentTimeout,
		Timeline:  []domain.TimelineEntry{{Step: saga.StepPlaced, At: at}},
		CreatedAt: at, UpdatedAt: at,
	}
}

// Every message any saga rule can emit, built from a real order, must pass its
// JSON Schema. The outbox writer would refuse it otherwise, failing the request.
func TestEveryEmittedEventMatchesItsSchema(t *testing.T) {
	v := newValidator(t)
	seen := map[string]bool{}

	created := orderCreated(ptr(sampleOrder(saga.PendingPayment)))
	if err := v.ValidateData(created.Type, 1, created.Data); err != nil {
		t.Fatalf("order.created: %v", err)
	}
	seen[created.Type] = true

	for _, rule := range saga.Table {
		for _, from := range rule.From {
			o := sampleOrder(from)
			if from != saga.Cancelled {
				o.CancellationReason = saga.ReasonNone
			}
			d, ok := saga.Decide(o.State(), rule.On)
			if !ok {
				continue
			}
			at := o.CreatedAt.Add(time.Minute)
			o.Apply(d, at)
			for _, ev := range eventsFor(&o, d, at) {
				if err := v.ValidateData(ev.Type, 1, ev.Data); err != nil {
					t.Errorf("%s from %s emits an invalid %s: %v", rule.On, from, ev.Type, err)
				}
				if ev.CorrelationID != o.ID {
					t.Errorf("%s has no correlation id", ev.Type)
				}
				seen[ev.Type] = true
			}
		}
	}
	for _, typ := range []string{contracts.OrderCreated, contracts.OrderPaid, contracts.OrderStatusChanged,
		contracts.OrderCancelled, contracts.PaymentRefundRequested, contracts.DeliveryAssignmentRequested} {
		if !seen[typ] {
			t.Errorf("no saga rule emits %s", typ)
		}
	}
}

func TestOrderPaidCarriesTheCustomerName(t *testing.T) {
	o := sampleOrder(saga.Paid)
	paid := orderPaid(&o)
	if paid.CustomerName != "Arta Krasniqi" || !paid.RespondBy.Equal(*o.RespondBy) || !paid.PlacedAt.Equal(o.CreatedAt) {
		t.Fatalf("order.paid is missing data: %+v", paid)
	}
}

func TestAssignmentGoesFromRestaurantToCustomer(t *testing.T) {
	o := sampleOrder(saga.Preparing)
	a := assignmentRequested(&o)
	if a.Pickup != o.PickupAddress || a.Dropoff != o.DeliveryAddress || !a.ReadyBy.Equal(*o.ReadyBy) {
		t.Fatalf("assignment uses the wrong addresses: %+v", a)
	}
}

// Every consumed event's example in packages/contracts must decode into the
// saga's input, so a change in a producer's contract breaks this test first.
func TestConsumedExamplesDecode(t *testing.T) {
	v := newValidator(t)
	s := &Service{log: slog.New(slog.NewTextHandler(io.Discard, nil)), now: time.Now,
		cfg: Config{RestaurantResponseTimeout: 5 * time.Minute}}
	want := map[string]saga.Trigger{
		contracts.PaymentSucceeded:        saga.PaymentSucceeded,
		contracts.PaymentRefunded:         saga.PaymentRefunded,
		contracts.RestaurantOrderAccepted: saga.RestaurantAccepted,
		contracts.RestaurantOrderRejected: saga.RestaurantRejected,
		contracts.RestaurantOrderReady:    saga.RestaurantReady,
		contracts.DeliveryCourierAssigned: saga.CourierAssigned,
		contracts.DeliveryNoCourierFound:  saga.NoCourierFound,
		contracts.DeliveryPickedUp:        saga.CourierPickedUp,
		contracts.DeliveryDelivered:       saga.CourierDelivered,
	}
	if len(want) != len(ConsumedEvents) {
		t.Fatalf("test covers %d events, the service consumes %d", len(want), len(ConsumedEvents))
	}
	for _, typ := range ConsumedEvents {
		t.Run(typ, func(t *testing.T) {
			raw, err := contracts.Example(typ)
			if err != nil {
				t.Fatal(err)
			}
			env, err := v.Validate(raw)
			if err != nil {
				t.Fatalf("example does not match its own schema: %v", err)
			}
			in, err := s.toSagaInput(env)
			if err != nil {
				t.Fatal(err)
			}
			var data struct {
				OrderID string `json:"orderId"`
			}
			_ = json.Unmarshal(env.Data, &data)
			if in.orderID != data.OrderID || in.orderID == "" {
				t.Fatalf("order id %q, want %q", in.orderID, data.OrderID)
			}
			if in.trigger != want[typ] {
				t.Fatalf("trigger %s, want %s", in.trigger, want[typ])
			}
			if in.update != nil {
				o := sampleOrder(saga.PendingPayment)
				in.update(&o)
			}
		})
	}
}

func TestCourierDataIsCopiedFromMessages(t *testing.T) {
	v := newValidator(t)
	s := &Service{now: time.Now}
	raw, _ := contracts.Example(contracts.DeliveryCourierAssigned)
	env, err := v.Validate(raw)
	if err != nil {
		t.Fatal(err)
	}
	in, err := s.toSagaInput(env)
	if err != nil {
		t.Fatal(err)
	}
	o := sampleOrder(saga.Preparing)
	o.Courier, o.EstimatedDeliveryAt = nil, nil
	in.update(&o)
	name, vehicle := exampleCourier(t)
	if o.Courier == nil || o.Courier.Name != name || o.Courier.Vehicle != vehicle || o.EstimatedDeliveryAt == nil {
		t.Fatalf("courier not stored: %+v", o.Courier)
	}
}

func TestUnknownMessageTypeIsRejected(t *testing.T) {
	s := &Service{now: time.Now}
	if _, err := s.toSagaInput(contracts.Envelope{Type: contracts.UserRegistered, Version: 1}); err == nil {
		t.Fatal("expected an error for a message the saga does not handle")
	}
}

func TestBindingsAreVersionedRoutingKeys(t *testing.T) {
	keys := Bindings()
	if len(keys) != len(ConsumedEvents) || keys[0] != "payment.succeeded.v1" {
		t.Fatalf("unexpected bindings %v", keys)
	}
}

// exampleCourier returns the courier named in the courier_assigned example, so
// tests compare against the contract instead of repeating a demo name.
func exampleCourier(t *testing.T) (name, vehicle string) {
	t.Helper()
	raw, err := contracts.Example(contracts.DeliveryCourierAssigned)
	if err != nil {
		t.Fatal(err)
	}
	var env struct {
		Data struct {
			CourierName string `json:"courierName"`
			Vehicle     string `json:"vehicle"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &env); err != nil {
		t.Fatal(err)
	}
	return env.Data.CourierName, env.Data.Vehicle
}

func ptr[T any](v T) *T { return &v }
