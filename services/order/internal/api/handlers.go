// Package api serves the order service's HTTP endpoints.
package api

import (
	"context"
	_ "embed"
	"errors"
	"log/slog"
	"net/http"

	"dashly/kit/auth"
	"dashly/kit/httpx"
	"dashly/kit/logx"
	"dashly/order/internal/domain"
	"dashly/order/internal/pricing"
	"dashly/order/internal/restaurant"
	"dashly/order/internal/saga"
	"dashly/order/internal/service"
	"dashly/order/internal/store"
)

// Orders is what the handlers need from the service layer.
type Orders interface {
	QuoteOrder(ctx context.Context, c service.Customer, in service.CheckoutInput) (service.Quote, error)
	PlaceOrder(ctx context.Context, c service.Customer, key string, in service.CheckoutInput) (domain.Order, bool, error)
	GetOrder(ctx context.Context, id string) (domain.Order, error)
	ListOrders(ctx context.Context, f store.ListFilter) (store.Page, error)
	CancelOrder(ctx context.Context, customerID, orderID string) (domain.Order, error)
	Stats(ctx context.Context) (store.Stats, error)
}

// Paging limits for the order lists.
const (
	defaultPageSize = 20
	maxPageSize     = 100
)

// platformCurrency is the currency of the admin totals; every demo restaurant uses it.
const platformCurrency = "EUR"

//go:embed openapi.json
var openAPI []byte

// Handler serves the order endpoints.
type Handler struct {
	orders Orders
	log    *slog.Logger
}

// Register adds every order route to the router. Each route verifies the
// access token itself; the gateway's check is not trusted on its own.
func Register(rt *httpx.Router, orders Orders, verifier *auth.Verifier, log *slog.Logger) {
	h := &Handler{orders: orders, log: log}
	customer := verifier.Require(httpx.Error, auth.RoleCustomer)
	customerOrAdmin := verifier.Require(httpx.Error, auth.RoleCustomer, auth.RoleAdmin)
	admin := verifier.Require(httpx.Error, auth.RoleAdmin)

	rt.Handle("POST /orders/quote", customer(http.HandlerFunc(h.quote)))
	rt.Handle("POST /orders", customer(http.HandlerFunc(h.place)))
	rt.Handle("GET /orders", customer(http.HandlerFunc(h.listMine)))
	rt.Handle("GET /orders/{id}", customerOrAdmin(http.HandlerFunc(h.get)))
	rt.Handle("POST /orders/{id}/cancel", customer(http.HandlerFunc(h.cancel)))
	rt.Handle("GET /admin/orders", admin(http.HandlerFunc(h.adminList)))
	rt.Handle("GET /admin/orders/stats", admin(http.HandlerFunc(h.stats)))
	rt.HandleFunc("GET /openapi.json", httpx.OpenAPI(openAPI))
}

// quote prices a checkout for the summary screen.
func (h *Handler) quote(w http.ResponseWriter, r *http.Request) {
	req, ok := h.readCheckout(w, r)
	if !ok {
		return
	}
	q, err := h.orders.QuoteOrder(r.Context(), customerOf(r), req.toInput())
	if err != nil {
		h.fail(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, toQuoteResponse(q))
}

// place creates an order. A retry with the same Idempotency-Key returns the original.
func (h *Handler) place(w http.ResponseWriter, r *http.Request) {
	key := r.Header.Get("Idempotency-Key")
	if !validIdempotencyKey(key) {
		httpx.Error(w, r, http.StatusBadRequest, "idempotency_key_required",
			"Send an Idempotency-Key header (up to 200 printable characters) so a retry cannot order twice.")
		return
	}
	req, ok := h.readCheckout(w, r)
	if !ok {
		return
	}
	o, created, err := h.orders.PlaceOrder(r.Context(), customerOf(r), key, req.toInput())
	if err != nil {
		h.fail(w, r, err)
		return
	}
	status := http.StatusCreated
	if !created {
		w.Header().Set("Idempotent-Replayed", "true")
		status = http.StatusOK
	}
	httpx.JSON(w, status, toOrderResponse(o))
}

// listMine returns the caller's orders, newest first.
func (h *Handler) listMine(w http.ResponseWriter, r *http.Request) {
	req, fields := httpx.ParsePage(r, defaultPageSize, maxPageSize)
	if len(fields) > 0 {
		httpx.ValidationError(w, r, fields)
		return
	}
	claims, _ := auth.FromContext(r.Context())
	p, err := h.orders.ListOrders(r.Context(), store.ListFilter{CustomerID: claims.UserID(), Page: req.Page, PageSize: req.PageSize})
	if err != nil {
		h.fail(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, toPageResponse(p, req))
}

// get returns one order to its customer or an admin.
func (h *Handler) get(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !isUUID(id) {
		h.fail(w, r, service.ErrNotFound)
		return
	}
	o, err := h.orders.GetOrder(r.Context(), id)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	claims, _ := auth.FromContext(r.Context())
	if claims.Role != auth.RoleAdmin && o.CustomerID != claims.UserID() {
		// Answer as if it did not exist, so nobody can learn which ids are real.
		h.fail(w, r, service.ErrNotFound)
		return
	}
	httpx.JSON(w, http.StatusOK, toOrderResponse(o))
}

// cancel cancels the caller's order if the restaurant has not accepted it yet.
func (h *Handler) cancel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !isUUID(id) {
		h.fail(w, r, service.ErrNotFound)
		return
	}
	claims, _ := auth.FromContext(r.Context())
	o, err := h.orders.CancelOrder(r.Context(), claims.UserID(), id)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, toOrderResponse(o))
}

// adminList returns every order, optionally filtered by status.
func (h *Handler) adminList(w http.ResponseWriter, r *http.Request) {
	req, fields := httpx.ParsePage(r, defaultPageSize, maxPageSize)
	status := saga.Status(r.URL.Query().Get("status"))
	if status != "" && !status.Valid() {
		fields["status"] = "is not a known order status"
	}
	if len(fields) > 0 {
		httpx.ValidationError(w, r, fields)
		return
	}
	p, err := h.orders.ListOrders(r.Context(), store.ListFilter{Status: status, Page: req.Page, PageSize: req.PageSize})
	if err != nil {
		h.fail(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, toPageResponse(p, req))
}

// stats returns order counts for the admin dashboard.
func (h *Handler) stats(w http.ResponseWriter, r *http.Request) {
	s, err := h.orders.Stats(r.Context())
	if err != nil {
		h.fail(w, r, err)
		return
	}
	res := statsResponse{ByStatus: map[string]int{}, Currency: platformCurrency, Today: todayResponse{
		Orders: s.Today.Orders, Revenue: s.Today.Revenue, Cancelled: s.Today.Cancelled, Refunded: s.Today.Refunded,
	}}
	for status, n := range s.ByStatus {
		res.ByStatus[string(status)] = n
	}
	httpx.JSON(w, http.StatusOK, res)
}

// readCheckout decodes, normalises and validates a checkout body. It writes the
// error response itself and returns false when the request is unusable.
func (h *Handler) readCheckout(w http.ResponseWriter, r *http.Request) (checkoutRequest, bool) {
	var req checkoutRequest
	if !httpx.ReadJSON(w, r, &req) {
		return req, false
	}
	req.normalize()
	if fields := validateCheckout(req); len(fields) > 0 {
		httpx.ValidationError(w, r, fields)
		return req, false
	}
	return req, true
}

// fail maps a service error to its status code and stable error code.
func (h *Handler) fail(w http.ResponseWriter, r *http.Request, err error) {
	var rejected *restaurant.RejectedError
	switch {
	case errors.Is(err, service.ErrNotFound):
		httpx.Error(w, r, http.StatusNotFound, "order_not_found", "We could not find that order.")
	case errors.Is(err, service.ErrCannotCancel):
		httpx.Error(w, r, http.StatusConflict, "cannot_cancel", "The restaurant has already accepted this order, so it can no longer be cancelled.")
	case errors.Is(err, service.ErrIdempotencyKeyReused):
		httpx.Error(w, r, http.StatusConflict, "idempotency_key_reused", "This Idempotency-Key was already used for a different order.")
	case errors.Is(err, pricing.ErrBelowMinimum):
		httpx.Error(w, r, http.StatusUnprocessableEntity, "below_minimum_order", "Add a little more: the order is below the restaurant's minimum.")
	case errors.Is(err, pricing.ErrPromoNotApplicable):
		httpx.Error(w, r, http.StatusUnprocessableEntity, "promo_not_applicable", "This promo code only works on your first order.")
	case errors.Is(err, pricing.ErrUnknownPromo):
		httpx.Error(w, r, http.StatusUnprocessableEntity, "promo_not_applicable", "This promo code does not exist.")
	case errors.As(err, &rejected):
		httpx.JSON(w, rejected.Status, httpx.ErrorBody{Error: httpx.ErrorDetail{
			Code: rejected.Code, Message: rejected.Message, Fields: rejected.Fields, RequestID: logx.RequestID(r.Context()),
		}})
	case errors.Is(err, restaurant.ErrUnavailable):
		h.log.WarnContext(r.Context(), "restaurant service unavailable", "error", err)
		httpx.Error(w, r, http.StatusServiceUnavailable, "dependency_unavailable", "We cannot reach the restaurant right now. Please try again in a moment.")
	default:
		httpx.InternalError(w, r, h.log, err)
	}
}

func customerOf(r *http.Request) service.Customer {
	claims, _ := auth.FromContext(r.Context())
	return service.Customer{ID: claims.UserID(), Name: claims.Name}
}
