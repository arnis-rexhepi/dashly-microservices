// Package pricing turns a restaurant quote into what the customer pays. All
// amounts are integers in minor units (cents for EUR, so 450 is €4.50), so there is no float rounding.
package pricing

import (
	"errors"
	"strings"
)

// Service fee rules: 5 % of the food, at least €0.40 and at most €2.00.
const (
	ServiceFeePercent = 5
	MinServiceFee     = 40
	MaxServiceFee     = 200
)

// WelcomePromo gives 10 % off the food on a customer's first order.
const (
	WelcomePromo        = "WELCOME10"
	WelcomePromoPercent = 10
)

// Errors a customer can fix by changing the order.
var (
	ErrBelowMinimum       = errors.New("the order is below the restaurant's minimum")
	ErrUnknownPromo       = errors.New("this promo code does not exist")
	ErrPromoNotApplicable = errors.New("this promo code only works on your first order")
)

// Input is everything needed to price an order.
type Input struct {
	// Subtotal is the food total from the restaurant quote.
	Subtotal    int64
	DeliveryFee int64
	MinOrder    int64
	PromoCode   string
	// FirstOrder is true when the customer has no earlier order that was not cancelled.
	FirstOrder bool
}

// Breakdown is the priced order shown at checkout and stored with the order.
type Breakdown struct {
	Subtotal    int64
	DeliveryFee int64
	ServiceFee  int64
	Discount    int64
	Total       int64
	// PromoCode is the normalised code that was applied, or empty.
	PromoCode string
}

// NormalizePromo trims and upper-cases a code, so "welcome10 " still works.
func NormalizePromo(code string) string {
	return strings.ToUpper(strings.TrimSpace(code))
}

// Price computes fees, discount and total, or explains why the order cannot be placed.
func Price(in Input) (Breakdown, error) {
	if in.Subtotal < in.MinOrder {
		return Breakdown{}, ErrBelowMinimum
	}
	b := Breakdown{
		Subtotal:    in.Subtotal,
		DeliveryFee: in.DeliveryFee,
		ServiceFee:  ServiceFee(in.Subtotal),
	}
	if code := NormalizePromo(in.PromoCode); code != "" {
		if code != WelcomePromo {
			return Breakdown{}, ErrUnknownPromo
		}
		if !in.FirstOrder {
			return Breakdown{}, ErrPromoNotApplicable
		}
		b.Discount = percentOf(in.Subtotal, WelcomePromoPercent)
		b.PromoCode = code
	}
	b.Total = b.Subtotal - b.Discount + b.DeliveryFee + b.ServiceFee
	return b, nil
}

// ServiceFee is 5 % of the subtotal, kept between the minimum and maximum fee.
func ServiceFee(subtotal int64) int64 {
	return min(max(percentOf(subtotal, ServiceFeePercent), MinServiceFee), MaxServiceFee)
}

// percentOf returns pct % of amount, rounded half up to the nearest minor unit.
func percentOf(amount, pct int64) int64 {
	return (amount*pct + 50) / 100
}
