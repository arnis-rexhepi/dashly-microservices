package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"dashly/contracts"
	"dashly/kit/outbox"
	"dashly/order/internal/domain"
	"dashly/order/internal/ordermetrics"
	"dashly/order/internal/pricing"
	"dashly/order/internal/restaurant"
	"dashly/order/internal/saga"
	"dashly/order/internal/store"
)

// ErrInconsistentQuote means the restaurant priced different items than we asked for.
var ErrInconsistentQuote = errors.New("the restaurant returned a quote that does not match the order")

// Customer is the signed-in customer placing the order.
type Customer struct {
	ID   string
	Name string
}

// ItemInput is one requested menu item.
type ItemInput struct {
	MenuItemID string `json:"menuItemId"`
	Quantity   int    `json:"quantity"`
	Notes      string `json:"notes,omitempty"`
}

// CheckoutInput is a validated checkout request.
type CheckoutInput struct {
	RestaurantID    string            `json:"restaurantId"`
	Items           []ItemInput       `json:"items"`
	DeliveryAddress contracts.Address `json:"deliveryAddress"`
	PromoCode       string            `json:"promoCode,omitempty"`
}

// Quote is the checkout summary shown before the customer pays.
type Quote struct {
	Lines     []domain.Item
	Breakdown pricing.Breakdown
	Currency  string
}

// QuoteOrder prices a checkout without placing it.
func (s *Service) QuoteOrder(ctx context.Context, c Customer, in CheckoutInput) (Quote, error) {
	priced, err := s.priceAtRestaurant(ctx, in)
	if err != nil {
		return Quote{}, err
	}
	first, err := store.IsFirstOrder(ctx, s.pool, c.ID)
	if err != nil {
		return Quote{}, err
	}
	b, err := priced.price(in.PromoCode, first)
	if err != nil {
		return Quote{}, err
	}
	return Quote{Lines: priced.items, Breakdown: b, Currency: priced.restaurant.Currency}, nil
}

// PlaceOrder creates an order waiting for payment. The idempotency key makes a
// retried request safe: the same key and body return the first order (created
// is false), the same key with a different body is refused.
func (s *Service) PlaceOrder(ctx context.Context, c Customer, key string, in CheckoutInput) (order domain.Order, created bool, err error) {
	hash := requestHash(in)

	// A retry of a finished checkout needs no call to the restaurant.
	if o, found, err := s.replay(ctx, s.pool, c.ID, key, hash); err != nil || found {
		return o, false, err
	}

	priced, err := s.priceAtRestaurant(ctx, in)
	if err != nil {
		return domain.Order{}, false, err
	}

	err = outbox.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		if err := store.LockCustomer(ctx, tx, c.ID); err != nil {
			return err
		}
		// Check again under the lock: a parallel request with the same key may
		// have finished while we were talking to the restaurant.
		o, found, err := s.replay(ctx, tx, c.ID, key, hash)
		if err != nil || found {
			order = o
			return err
		}
		first, err := store.IsFirstOrder(ctx, tx, c.ID)
		if err != nil {
			return err
		}
		b, err := priced.price(in.PromoCode, first)
		if err != nil {
			return err
		}
		order, err = s.newOrder(c, in, priced, b)
		if err != nil {
			return err
		}
		if err := store.InsertOrder(ctx, tx, &order); err != nil {
			return err
		}
		if err := store.SaveIdempotencyKey(ctx, tx, c.ID, key, hash, order.ID); err != nil {
			return err
		}
		created = true
		return s.outbox.Enqueue(ctx, tx, orderCreated(&order))
	})
	if err != nil {
		return domain.Order{}, false, err
	}
	if created {
		ordermetrics.RecordCreated()
		s.log.InfoContext(ctx, "order placed", "order_id", order.ID, "restaurant_id", order.RestaurantID, "total", order.Total)
	}
	return order, created, nil
}

// replay returns the order an idempotency key already created, if any.
func (s *Service) replay(ctx context.Context, db store.DB, customerID, key, hash string) (domain.Order, bool, error) {
	rec, found, err := store.FindIdempotencyKey(ctx, db, customerID, key)
	if err != nil || !found {
		return domain.Order{}, false, err
	}
	if rec.RequestHash != hash {
		return domain.Order{}, false, ErrIdempotencyKeyReused
	}
	o, err := store.GetOrder(ctx, db, rec.OrderID)
	if err != nil {
		return domain.Order{}, false, err
	}
	return o, true, nil
}

func (s *Service) newOrder(c Customer, in CheckoutInput, priced pricedItems, b pricing.Breakdown) (domain.Order, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return domain.Order{}, err
	}
	now := s.clock()
	return domain.Order{
		ID:              id.String(),
		CustomerID:      c.ID,
		CustomerName:    c.Name,
		RestaurantID:    priced.restaurant.ID,
		RestaurantName:  priced.restaurant.Name,
		Status:          saga.PendingPayment,
		Items:           priced.items,
		Subtotal:        b.Subtotal,
		DeliveryFee:     b.DeliveryFee,
		ServiceFee:      b.ServiceFee,
		Discount:        b.Discount,
		Total:           b.Total,
		Currency:        priced.restaurant.Currency,
		PromoCode:       b.PromoCode,
		DeliveryAddress: in.DeliveryAddress,
		PickupAddress:   priced.restaurant.Address,
		PaymentDueAt:    now.Add(s.cfg.PaymentTimeout),
		RefundStatus:    saga.RefundNone,
		Timeline:        []domain.TimelineEntry{{Step: saga.StepPlaced, At: now}},
		CreatedAt:       now,
		UpdatedAt:       now,
	}, nil
}

// pricedItems is a restaurant quote checked against what the customer asked for.
type pricedItems struct {
	restaurant restaurant.Restaurant
	items      []domain.Item
	subtotal   int64
}

func (p pricedItems) price(promo string, firstOrder bool) (pricing.Breakdown, error) {
	return pricing.Price(pricing.Input{
		Subtotal: p.subtotal, DeliveryFee: p.restaurant.DeliveryFee, MinOrder: p.restaurant.MinOrder,
		PromoCode: promo, FirstOrder: firstOrder,
	})
}

// priceAtRestaurant gets current prices from the restaurant service and builds
// the order lines from them. Prices sent by the browser are never used.
func (s *Service) priceAtRestaurant(ctx context.Context, in CheckoutInput) (pricedItems, error) {
	req := restaurant.QuoteRequest{RestaurantID: in.RestaurantID, Items: make([]restaurant.QuoteItem, len(in.Items))}
	for i, it := range in.Items {
		req.Items[i] = restaurant.QuoteItem{MenuItemID: it.MenuItemID, Quantity: it.Quantity}
	}
	q, err := s.quotes.Quote(ctx, req)
	if err != nil {
		return pricedItems{}, err
	}
	if !q.Restaurant.IsOpen || !q.Restaurant.IsAcceptingOrders {
		return pricedItems{}, &restaurant.RejectedError{
			Status: http.StatusUnprocessableEntity, Code: "restaurant_closed",
			Message: "This restaurant is not taking orders right now.",
		}
	}
	if q.Restaurant.ID != in.RestaurantID {
		return pricedItems{}, fmt.Errorf("%w: restaurant %s instead of %s", ErrInconsistentQuote, q.Restaurant.ID, in.RestaurantID)
	}

	byID := make(map[string]restaurant.Line, len(q.Lines))
	for _, l := range q.Lines {
		byID[l.MenuItemID] = l
	}
	p := pricedItems{restaurant: q.Restaurant, items: make([]domain.Item, len(in.Items))}
	for i, it := range in.Items {
		line, ok := byID[it.MenuItemID]
		if !ok || line.Quantity != it.Quantity || line.UnitPrice < 0 {
			return pricedItems{}, fmt.Errorf("%w: line for %s", ErrInconsistentQuote, it.MenuItemID)
		}
		// Recompute the line total from the unit price rather than trusting a sum.
		total := line.UnitPrice * int64(it.Quantity)
		p.items[i] = domain.Item{
			MenuItemID: it.MenuItemID, Name: line.Name, Quantity: it.Quantity,
			UnitPrice: line.UnitPrice, LineTotal: total, Notes: it.Notes,
		}
		p.subtotal += total
	}
	if len(q.Lines) != len(in.Items) {
		return pricedItems{}, fmt.Errorf("%w: %d lines for %d items", ErrInconsistentQuote, len(q.Lines), len(in.Items))
	}
	if p.subtotal != q.Subtotal {
		s.log.WarnContext(ctx, "restaurant subtotal differs from its lines, using the lines",
			"restaurant_id", in.RestaurantID, "quoted", q.Subtotal, "computed", p.subtotal)
	}
	return p, nil
}

// requestHash fingerprints a checkout so a reused idempotency key with a
// different body can be told apart from an honest retry. It hashes the parsed
// request, so whitespace or key order in the JSON does not matter.
func requestHash(in CheckoutInput) string {
	in.PromoCode = pricing.NormalizePromo(in.PromoCode)
	raw, _ := json.Marshal(in)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}
