package api

import (
	"time"

	"dashly/contracts"
	"dashly/kit/httpx"
	"dashly/order/internal/domain"
	"dashly/order/internal/service"
	"dashly/order/internal/store"
)

// checkoutRequest is the body of POST /orders and POST /orders/quote.
type checkoutRequest struct {
	RestaurantID    string        `json:"restaurantId"`
	Items           []itemRequest `json:"items"`
	DeliveryAddress *addressInput `json:"deliveryAddress"`
	PromoCode       string        `json:"promoCode"`
}

type itemRequest struct {
	MenuItemID string `json:"menuItemId"`
	Quantity   int    `json:"quantity"`
	Notes      string `json:"notes"`
}

// addressInput uses a pointer for the location so a missing one is told apart
// from the point 0,0.
type addressInput struct {
	Line     string              `json:"line"`
	Location *contracts.GeoPoint `json:"location"`
	Notes    string              `json:"notes"`
}

type orderResponse struct {
	ID                  string                 `json:"id"`
	Status              string                 `json:"status"`
	CustomerID          string                 `json:"customerId"`
	RestaurantID        string                 `json:"restaurantId"`
	RestaurantName      string                 `json:"restaurantName"`
	Items               []domain.Item          `json:"items"`
	Subtotal            int64                  `json:"subtotal"`
	DeliveryFee         int64                  `json:"deliveryFee"`
	ServiceFee          int64                  `json:"serviceFee"`
	Discount            int64                  `json:"discount"`
	Total               int64                  `json:"total"`
	Currency            string                 `json:"currency"`
	DeliveryAddress     contracts.Address      `json:"deliveryAddress"`
	PickupAddress       contracts.Address      `json:"pickupAddress"`
	Courier             *courierResponse       `json:"courier"`
	EstimatedDeliveryAt *time.Time             `json:"estimatedDeliveryAt"`
	PaymentDueAt        time.Time              `json:"paymentDueAt"`
	CancellationReason  *string                `json:"cancellationReason"`
	RefundStatus        string                 `json:"refundStatus"`
	Timeline            []domain.TimelineEntry `json:"timeline"`
	CreatedAt           time.Time              `json:"createdAt"`
	UpdatedAt           time.Time              `json:"updatedAt"`
}

type courierResponse struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Vehicle string `json:"vehicle"`
}

type quoteResponse struct {
	Lines       []domain.Item `json:"lines"`
	Subtotal    int64         `json:"subtotal"`
	DeliveryFee int64         `json:"deliveryFee"`
	ServiceFee  int64         `json:"serviceFee"`
	Discount    int64         `json:"discount"`
	Total       int64         `json:"total"`
	Currency    string        `json:"currency"`
}

type statsResponse struct {
	ByStatus map[string]int `json:"byStatus"`
	Today    todayResponse  `json:"today"`
	Currency string         `json:"currency"`
}

type todayResponse struct {
	Orders    int   `json:"orders"`
	Revenue   int64 `json:"revenue"`
	Cancelled int   `json:"cancelled"`
	Refunded  int   `json:"refunded"`
}

func (r checkoutRequest) toInput() service.CheckoutInput {
	in := service.CheckoutInput{RestaurantID: r.RestaurantID, PromoCode: r.PromoCode, Items: make([]service.ItemInput, len(r.Items))}
	for i, it := range r.Items {
		in.Items[i] = service.ItemInput{MenuItemID: it.MenuItemID, Quantity: it.Quantity, Notes: it.Notes}
	}
	if a := r.DeliveryAddress; a != nil && a.Location != nil {
		in.DeliveryAddress = contracts.Address{Line: a.Line, Location: *a.Location, Notes: a.Notes}
	}
	return in
}

func toOrderResponse(o domain.Order) orderResponse {
	res := orderResponse{
		ID: o.ID, Status: string(o.Status), CustomerID: o.CustomerID,
		RestaurantID: o.RestaurantID, RestaurantName: o.RestaurantName, Items: o.Items,
		Subtotal: o.Subtotal, DeliveryFee: o.DeliveryFee, ServiceFee: o.ServiceFee,
		Discount: o.Discount, Total: o.Total, Currency: o.Currency,
		DeliveryAddress: o.DeliveryAddress, PickupAddress: o.PickupAddress,
		EstimatedDeliveryAt: utcPtr(o.EstimatedDeliveryAt), PaymentDueAt: o.PaymentDueAt.UTC(),
		RefundStatus: string(o.RefundStatus), Timeline: make([]domain.TimelineEntry, len(o.Timeline)),
		CreatedAt: o.CreatedAt.UTC(), UpdatedAt: o.UpdatedAt.UTC(),
	}
	for i, e := range o.Timeline {
		res.Timeline[i] = domain.TimelineEntry{Step: e.Step, At: e.At.UTC()}
	}
	if o.Courier != nil {
		res.Courier = &courierResponse{ID: o.Courier.ID, Name: o.Courier.Name, Vehicle: o.Courier.Vehicle}
	}
	if o.CancellationReason != "" {
		reason := string(o.CancellationReason)
		res.CancellationReason = &reason
	}
	return res
}

func toPageResponse(p store.Page, req httpx.PageRequest) httpx.Page[orderResponse] {
	items := make([]orderResponse, len(p.Orders))
	for i, o := range p.Orders {
		items[i] = toOrderResponse(o)
	}
	return httpx.NewPage(items, req, p.Total)
}

func toQuoteResponse(q service.Quote) quoteResponse {
	return quoteResponse{
		Lines: q.Lines, Subtotal: q.Breakdown.Subtotal, DeliveryFee: q.Breakdown.DeliveryFee,
		ServiceFee: q.Breakdown.ServiceFee, Discount: q.Breakdown.Discount, Total: q.Breakdown.Total,
		Currency: q.Currency,
	}
}

func utcPtr(t *time.Time) *time.Time {
	if t == nil {
		return nil
	}
	u := t.UTC()
	return &u
}
