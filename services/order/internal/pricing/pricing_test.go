package pricing

import (
	"errors"
	"testing"
)

func TestServiceFeeIsClamped(t *testing.T) {
	cases := []struct {
		subtotal, want int64
	}{
		{0, MinServiceFee},
		{500, MinServiceFee},   // 5 % = 25, raised to the 40 minimum
		{800, 40},              // exactly the minimum
		{1780, 89},             // 5 % of €17.80 = €0.89
		{1790, 90},             // 89.5 rounds half up
		{4000, MaxServiceFee},  // exactly the maximum
		{10000, MaxServiceFee}, // 5 % = 500, capped at 200
	}
	for _, tc := range cases {
		if got := ServiceFee(tc.subtotal); got != tc.want {
			t.Errorf("ServiceFee(%d) = %d, want %d", tc.subtotal, got, tc.want)
		}
	}
}

func TestPriceWithoutPromo(t *testing.T) {
	b, err := Price(Input{Subtotal: 1780, DeliveryFee: 199, MinOrder: 1000})
	if err != nil {
		t.Fatal(err)
	}
	want := Breakdown{Subtotal: 1780, DeliveryFee: 199, ServiceFee: 89, Discount: 0, Total: 2068}
	if b != want {
		t.Fatalf("got %+v, want %+v", b, want)
	}
}

func TestWelcomePromoOnFirstOrder(t *testing.T) {
	b, err := Price(Input{Subtotal: 1780, DeliveryFee: 199, PromoCode: " welcome10 ", FirstOrder: true})
	if err != nil {
		t.Fatal(err)
	}
	// 10 % off the food only; fees are untouched and the service fee uses the full subtotal.
	if b.Discount != 178 || b.ServiceFee != 89 || b.Total != 1780-178+199+89 || b.PromoCode != WelcomePromo {
		t.Fatalf("unexpected breakdown %+v", b)
	}
}

func TestPromoErrors(t *testing.T) {
	cases := []struct {
		name string
		in   Input
		want error
	}{
		{"not the first order", Input{Subtotal: 1000, PromoCode: WelcomePromo, FirstOrder: false}, ErrPromoNotApplicable},
		{"unknown code", Input{Subtotal: 1000, PromoCode: "FREEFOOD", FirstOrder: true}, ErrUnknownPromo},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := Price(tc.in); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}
}

func TestMinimumOrder(t *testing.T) {
	if _, err := Price(Input{Subtotal: 999, MinOrder: 1000}); !errors.Is(err, ErrBelowMinimum) {
		t.Fatalf("got %v, want ErrBelowMinimum", err)
	}
	if _, err := Price(Input{Subtotal: 1000, MinOrder: 1000}); err != nil {
		t.Fatalf("an order exactly at the minimum must pass: %v", err)
	}
	// The minimum is checked against the food before any discount.
	if _, err := Price(Input{Subtotal: 1000, MinOrder: 1000, PromoCode: WelcomePromo, FirstOrder: true}); err != nil {
		t.Fatalf("a discount must not push an order under the minimum: %v", err)
	}
}
