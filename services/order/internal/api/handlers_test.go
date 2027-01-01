package api

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"dashly/contracts"
	"dashly/kit/auth"
	"dashly/kit/httpx"
	"dashly/order/internal/domain"
	"dashly/order/internal/pricing"
	"dashly/order/internal/restaurant"
	"dashly/order/internal/saga"
	"dashly/order/internal/service"
	"dashly/order/internal/store"
)

const (
	artaID  = "7c9e6679-7425-40de-944b-e07fc1f90ae7"
	arbenID = "16fd2706-8baf-433b-82eb-8c7fada847da"
	adminID = "e02fd0e4-00fd-490a-a8f4-5c8d8b8e0a51"
	orderID = "0f8fad5b-d9cb-469f-a165-70867728950e"
)

// fakeOrders records calls and answers with whatever the test sets.
type fakeOrders struct {
	placeKey  string
	placeIn   service.CheckoutInput
	placeWho  service.Customer
	placeErr  error
	replayed  bool
	quoteErr  error
	order     domain.Order
	getErr    error
	cancelBy  string
	cancelErr error
	listedBy  store.ListFilter
}

func (f *fakeOrders) QuoteOrder(_ context.Context, _ service.Customer, _ service.CheckoutInput) (service.Quote, error) {
	if f.quoteErr != nil {
		return service.Quote{}, f.quoteErr
	}
	return service.Quote{Lines: f.order.Items, Breakdown: pricing.Breakdown{Subtotal: 800, ServiceFee: 40, Total: 840}, Currency: "EUR"}, nil
}

func (f *fakeOrders) PlaceOrder(_ context.Context, c service.Customer, key string, in service.CheckoutInput) (domain.Order, bool, error) {
	f.placeKey, f.placeIn, f.placeWho = key, in, c
	return f.order, !f.replayed, f.placeErr
}

func (f *fakeOrders) GetOrder(context.Context, string) (domain.Order, error) {
	return f.order, f.getErr
}

func (f *fakeOrders) ListOrders(_ context.Context, filter store.ListFilter) (store.Page, error) {
	f.listedBy = filter
	return store.Page{Orders: []domain.Order{f.order}, Total: 1}, nil
}

func (f *fakeOrders) CancelOrder(_ context.Context, customerID, _ string) (domain.Order, error) {
	f.cancelBy = customerID
	return f.order, f.cancelErr
}

func (f *fakeOrders) Stats(context.Context) (store.Stats, error) {
	return store.Stats{ByStatus: map[saga.Status]int{saga.Paid: 2}, Today: store.TodayStats{Orders: 3, Revenue: 2820}}, nil
}

type testAPI struct {
	srv    *httptest.Server
	orders *fakeOrders
	key    ed25519.PrivateKey
}

func newTestAPI(t *testing.T) *testAPI {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(auth.JWKS{Keys: []auth.JWK{{
			Kty: "OKP", Crv: "Ed25519", Kid: "k1", Alg: "EdDSA", X: base64.RawURLEncoding.EncodeToString(pub),
		}}})
	}))
	t.Cleanup(jwks.Close)

	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	orders := &fakeOrders{order: sampleOrder()}
	rt := httpx.NewRouter("order", log)
	Register(rt, orders, auth.NewVerifier(jwks.URL), log)
	srv := httptest.NewServer(rt.Handler())
	t.Cleanup(srv.Close)
	return &testAPI{srv: srv, orders: orders, key: priv}
}

func (a *testAPI) token(t *testing.T, userID, role string) string {
	t.Helper()
	claims := &auth.Claims{
		RegisteredClaims: jwt.RegisteredClaims{
			Subject: userID, Issuer: auth.Issuer, Audience: jwt.ClaimStrings{auth.Audience},
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Minute)),
		},
		Role: role, Name: "Arta Krasniqi", Email: "customer@dashly.test",
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	tok.Header["kid"] = "k1"
	s, err := tok.SignedString(a.key)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

type call struct {
	method, path, token, body string
	headers                   map[string]string
}

func (a *testAPI) do(t *testing.T, c call) (*http.Response, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest(c.method, a.srv.URL+c.path, strings.NewReader(c.body))
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	for k, v := range c.headers {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var body map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&body)
	return resp, body
}

func errorCode(body map[string]any) string {
	e, _ := body["error"].(map[string]any)
	code, _ := e["code"].(string)
	return code
}

func sampleOrder() domain.Order {
	at := time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)
	return domain.Order{
		ID: orderID, CustomerID: artaID, RestaurantID: "a3bb189e-8bf9-4888-9912-ace4e6543002", RestaurantName: "Qebaptore te Sheshi",
		Status:   saga.PendingPayment,
		Items:    []domain.Item{{MenuItemID: "9b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b", Name: "Qebapa, 10 pieces", Quantity: 2, UnitPrice: 400, LineTotal: 800}},
		Subtotal: 800, DeliveryFee: 100, ServiceFee: 40, Total: 940, Currency: "EUR",
		DeliveryAddress: contracts.Address{Line: "Rr. Fehmi Agani 20, Prishtinë", Location: contracts.GeoPoint{Lat: 42.6571, Lng: 21.1607}},
		PaymentDueAt:    at.Add(15 * time.Minute), RefundStatus: saga.RefundNone,
		Timeline:  []domain.TimelineEntry{{Step: saga.StepPlaced, At: at}},
		CreatedAt: at, UpdatedAt: at,
	}
}

const validBody = `{
  "restaurantId": "a3bb189e-8bf9-4888-9912-ace4e6543002",
  "items": [{"menuItemId": "9b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b", "quantity": 2, "notes": " no onions "}],
  "deliveryAddress": {"line": "Rr. Fehmi Agani 20, Prishtinë", "location": {"lat": 42.6571, "lng": 21.1607}},
  "promoCode": "welcome10"
}`

func TestAuthAndRoles(t *testing.T) {
	a := newTestAPI(t)
	customer := a.token(t, artaID, "customer")
	courier := a.token(t, arbenID, "courier")
	cases := []struct {
		name string
		c    call
		want int
	}{
		{"no token", call{method: "GET", path: "/orders"}, 401},
		{"garbage token", call{method: "GET", path: "/orders", token: "not-a-jwt"}, 401},
		{"courier cannot order", call{method: "POST", path: "/orders", token: courier, body: validBody,
			headers: map[string]string{"Idempotency-Key": "k-1"}}, 403},
		{"customer cannot see admin list", call{method: "GET", path: "/admin/orders", token: customer}, 403},
		{"customer cannot see stats", call{method: "GET", path: "/admin/orders/stats", token: customer}, 403},
		{"courier cannot read orders", call{method: "GET", path: "/orders/" + orderID, token: courier}, 403},
		{"openapi is public", call{method: "GET", path: "/openapi.json"}, 200},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if resp, body := a.do(t, tc.c); resp.StatusCode != tc.want {
				t.Fatalf("status %d (%v), want %d", resp.StatusCode, body, tc.want)
			}
		})
	}
}

func TestPlaceOrderNeedsIdempotencyKey(t *testing.T) {
	a := newTestAPI(t)
	for _, key := range []string{"", "has space", strings.Repeat("k", 201)} {
		resp, body := a.do(t, call{method: "POST", path: "/orders", token: a.token(t, artaID, "customer"), body: validBody,
			headers: map[string]string{"Idempotency-Key": key}})
		if resp.StatusCode != 400 || errorCode(body) != "idempotency_key_required" {
			t.Fatalf("key %q: got %d %v", key, resp.StatusCode, body)
		}
	}
}

func TestPlaceOrderCreatesThenReplays(t *testing.T) {
	a := newTestAPI(t)
	tok := a.token(t, artaID, "customer")
	c := call{method: "POST", path: "/orders", token: tok, body: validBody, headers: map[string]string{"Idempotency-Key": "checkout-123"}}

	resp, body := a.do(t, c)
	if resp.StatusCode != 201 || body["id"] != orderID {
		t.Fatalf("got %d %v, want 201 with the order", resp.StatusCode, body)
	}
	f := a.orders
	if f.placeKey != "checkout-123" || f.placeWho.ID != artaID || f.placeWho.Name != "Arta Krasniqi" {
		t.Fatalf("service got key %q and customer %+v", f.placeKey, f.placeWho)
	}
	if f.placeIn.Items[0].Notes != "no onions" || f.placeIn.DeliveryAddress.Location.Lat != 42.6571 {
		t.Fatalf("request was not normalised and passed on: %+v", f.placeIn)
	}

	f.replayed = true
	resp, body = a.do(t, c)
	if resp.StatusCode != 200 || resp.Header.Get("Idempotent-Replayed") != "true" || body["id"] != orderID {
		t.Fatalf("replay got %d %v", resp.StatusCode, body)
	}

	f.placeErr = service.ErrIdempotencyKeyReused
	if resp, body := a.do(t, c); resp.StatusCode != 409 || errorCode(body) != "idempotency_key_reused" {
		t.Fatalf("reused key got %d %v", resp.StatusCode, body)
	}
}

func TestCheckoutValidation(t *testing.T) {
	a := newTestAPI(t)
	tok := a.token(t, artaID, "customer")
	cases := []struct {
		name   string
		body   string
		status int
		field  string
	}{
		{"malformed json", `{"restaurantId":`, 400, ""},
		{"unknown field such as a client price", strings.Replace(validBody, `"promoCode"`, `"total": 1, "promoCode"`, 1), 400, ""},
		{"bad restaurant id", strings.Replace(validBody, "a3bb189e-8bf9-4888-9912-ace4e6543002", "nope", 1), 422, "restaurantId"},
		{"no items", `{"restaurantId":"a3bb189e-8bf9-4888-9912-ace4e6543002","items":[],"deliveryAddress":{"line":"x","location":{"lat":1,"lng":1}}}`, 422, "items"},
		{"quantity zero", strings.Replace(validBody, `"quantity": 2`, `"quantity": 0`, 1), 422, "items.0.quantity"},
		{"quantity too high", strings.Replace(validBody, `"quantity": 2`, `"quantity": 51`, 1), 422, "items.0.quantity"},
		{"duplicate item", `{"restaurantId":"a3bb189e-8bf9-4888-9912-ace4e6543002","items":[{"menuItemId":"9b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b","quantity":1},{"menuItemId":"9B2C3D4E-5F60-4718-8A9B-0C1D2E3F4A5B","quantity":1}],"deliveryAddress":{"line":"x","location":{"lat":1,"lng":1}}}`, 422, "items.1.menuItemId"},
		{"missing address", `{"restaurantId":"a3bb189e-8bf9-4888-9912-ace4e6543002","items":[{"menuItemId":"9b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b","quantity":1}]}`, 422, "deliveryAddress"},
		{"missing location", strings.Replace(validBody, `, "location": {"lat": 42.6571, "lng": 21.1607}`, "", 1), 422, "deliveryAddress.location"},
		{"latitude out of range", strings.Replace(validBody, "42.6571", "91", 1), 422, "deliveryAddress.location.lat"},
		{"blank address line", strings.Replace(validBody, "Rr. Fehmi Agani 20, Prishtinë", "   ", 1), 422, "deliveryAddress.line"},
		{"long notes", strings.Replace(validBody, " no onions ", strings.Repeat("a", 201), 1), 422, "items.0.notes"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			for _, path := range []string{"/orders", "/orders/quote"} {
				resp, body := a.do(t, call{method: "POST", path: path, token: tok, body: tc.body,
					headers: map[string]string{"Idempotency-Key": "k-1"}})
				if resp.StatusCode != tc.status {
					t.Fatalf("%s: status %d (%v), want %d", path, resp.StatusCode, body, tc.status)
				}
				if code, _ := body["error"].(map[string]any)["code"].(string); tc.status == 400 && code != "bad_request" {
					t.Fatalf("%s: code %q, want the shared bad_request", path, code)
				}
				if tc.field != "" {
					fields, _ := body["error"].(map[string]any)["fields"].(map[string]any)
					if _, ok := fields[tc.field]; !ok {
						t.Fatalf("%s: no error for %s in %v", path, tc.field, fields)
					}
				}
			}
		})
	}
}

func TestServiceErrorsMapToStatusCodes(t *testing.T) {
	cases := []struct {
		err    error
		status int
		code   string
	}{
		{pricing.ErrBelowMinimum, 422, "below_minimum_order"},
		{pricing.ErrPromoNotApplicable, 422, "promo_not_applicable"},
		{pricing.ErrUnknownPromo, 422, "promo_not_applicable"},
		{&restaurant.RejectedError{Status: 422, Code: "item_unavailable", Fields: map[string]string{"items.0.menuItemId": "sold out"}}, 422, "item_unavailable"},
		{&restaurant.RejectedError{Status: 422, Code: "restaurant_closed"}, 422, "restaurant_closed"},
		{&restaurant.RejectedError{Status: 404, Code: "restaurant_not_found"}, 404, "restaurant_not_found"},
		{fmt.Errorf("wrapped: %w", restaurant.ErrUnavailable), 503, "dependency_unavailable"},
		{fmt.Errorf("database exploded"), 500, "internal_error"},
	}
	for _, tc := range cases {
		t.Run(tc.code, func(t *testing.T) {
			a := newTestAPI(t)
			a.orders.quoteErr = tc.err
			resp, body := a.do(t, call{method: "POST", path: "/orders/quote", token: a.token(t, artaID, "customer"), body: validBody})
			if resp.StatusCode != tc.status || errorCode(body) != tc.code {
				t.Fatalf("got %d %v, want %d %s", resp.StatusCode, body, tc.status, tc.code)
			}
			if msg := body["error"].(map[string]any)["message"].(string); strings.Contains(msg, "exploded") {
				t.Fatal("internal error details leaked to the client")
			}
		})
	}
}

func TestQuoteResponse(t *testing.T) {
	a := newTestAPI(t)
	resp, body := a.do(t, call{method: "POST", path: "/orders/quote", token: a.token(t, artaID, "customer"), body: validBody})
	if resp.StatusCode != 200 || body["total"] != float64(840) || body["currency"] != "EUR" {
		t.Fatalf("got %d %v", resp.StatusCode, body)
	}
	for _, key := range []string{"lines", "subtotal", "deliveryFee", "serviceFee", "discount", "total", "currency"} {
		if _, ok := body[key]; !ok {
			t.Errorf("quote misses %s", key)
		}
	}
}

func TestOrderOwnership(t *testing.T) {
	a := newTestAPI(t)
	cases := []struct {
		name string
		tok  string
		path string
		want int
	}{
		{"owner sees the order", a.token(t, artaID, "customer"), "/orders/" + orderID, 200},
		{"admin sees any order", a.token(t, adminID, "admin"), "/orders/" + orderID, 200},
		{"another customer gets 404, not 403", a.token(t, arbenID, "customer"), "/orders/" + orderID, 404},
		{"malformed id is simply not found", a.token(t, artaID, "customer"), "/orders/not-a-uuid", 404},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp, body := a.do(t, call{method: "GET", path: tc.path, token: tc.tok})
			if resp.StatusCode != tc.want {
				t.Fatalf("got %d %v, want %d", resp.StatusCode, body, tc.want)
			}
			if tc.want == 404 && errorCode(body) != "order_not_found" {
				t.Fatalf("got code %s", errorCode(body))
			}
		})
	}
}

func TestOrderResponseShape(t *testing.T) {
	a := newTestAPI(t)
	_, body := a.do(t, call{method: "GET", path: "/orders/" + orderID, token: a.token(t, artaID, "customer")})
	for _, key := range []string{"id", "status", "customerId", "restaurantId", "restaurantName", "items", "subtotal",
		"deliveryFee", "serviceFee", "discount", "total", "currency", "deliveryAddress", "pickupAddress", "courier",
		"estimatedDeliveryAt", "paymentDueAt", "cancellationReason", "refundStatus", "timeline", "createdAt", "updatedAt"} {
		if _, ok := body[key]; !ok {
			t.Errorf("order misses %s", key)
		}
	}
	if body["courier"] != nil || body["cancellationReason"] != nil || body["refundStatus"] != "none" {
		t.Fatalf("unexpected values: courier %v, reason %v, refund %v", body["courier"], body["cancellationReason"], body["refundStatus"])
	}
	timeline := body["timeline"].([]any)
	if step := timeline[0].(map[string]any)["step"]; step != "placed" {
		t.Fatalf("timeline starts with %v", step)
	}
	if _, ok := body["customerName"]; ok {
		t.Fatal("internal fields must not leak into the response")
	}
}

func TestCancel(t *testing.T) {
	a := newTestAPI(t)
	tok := a.token(t, artaID, "customer")
	resp, _ := a.do(t, call{method: "POST", path: "/orders/" + orderID + "/cancel", token: tok})
	if resp.StatusCode != 200 || a.orders.cancelBy != artaID {
		t.Fatalf("got %d, cancelled by %q", resp.StatusCode, a.orders.cancelBy)
	}
	a.orders.cancelErr = service.ErrCannotCancel
	if resp, body := a.do(t, call{method: "POST", path: "/orders/" + orderID + "/cancel", token: tok}); resp.StatusCode != 409 || errorCode(body) != "cannot_cancel" {
		t.Fatalf("got %d %v, want 409 cannot_cancel", resp.StatusCode, body)
	}
	a.orders.cancelErr = service.ErrNotFound
	if resp, _ := a.do(t, call{method: "POST", path: "/orders/" + orderID + "/cancel", token: tok}); resp.StatusCode != 404 {
		t.Fatalf("got %d, want 404 for someone else's order", resp.StatusCode)
	}
}

func TestListsAndPaging(t *testing.T) {
	a := newTestAPI(t)
	resp, body := a.do(t, call{method: "GET", path: "/orders?page=2&pageSize=5", token: a.token(t, artaID, "customer")})
	if resp.StatusCode != 200 || body["page"] != float64(2) || body["pageSize"] != float64(5) || body["total"] != float64(1) {
		t.Fatalf("got %d %v", resp.StatusCode, body)
	}
	if a.orders.listedBy.CustomerID != artaID {
		t.Fatal("a customer's list must be limited to their own orders")
	}

	admin := a.token(t, adminID, "admin")
	if resp, _ := a.do(t, call{method: "GET", path: "/admin/orders?status=paid", token: admin}); resp.StatusCode != 200 {
		t.Fatalf("admin list got %d", resp.StatusCode)
	}
	if a.orders.listedBy.CustomerID != "" || a.orders.listedBy.Status != saga.Paid {
		t.Fatalf("admin filter passed wrongly: %+v", a.orders.listedBy)
	}
	for _, q := range []string{"status=shipped", "pageSize=101", "page=0", "page=abc"} {
		if resp, _ := a.do(t, call{method: "GET", path: "/admin/orders?" + q, token: admin}); resp.StatusCode != 422 {
			t.Fatalf("%s: got %d, want 422", q, resp.StatusCode)
		}
	}
}

func TestStats(t *testing.T) {
	a := newTestAPI(t)
	resp, body := a.do(t, call{method: "GET", path: "/admin/orders/stats", token: a.token(t, adminID, "admin")})
	if resp.StatusCode != 200 || body["currency"] != "EUR" {
		t.Fatalf("got %d %v", resp.StatusCode, body)
	}
	if body["byStatus"].(map[string]any)["paid"] != float64(2) || body["today"].(map[string]any)["revenue"] != float64(2820) {
		t.Fatalf("unexpected stats %v", body)
	}
}

func TestOpenAPIDocument(t *testing.T) {
	var doc struct {
		OpenAPI string                    `json:"openapi"`
		Paths   map[string]map[string]any `json:"paths"`
	}
	if err := json.Unmarshal(openAPI, &doc); err != nil {
		t.Fatalf("openapi.json is not valid JSON: %v", err)
	}
	if doc.OpenAPI != "3.1.0" {
		t.Fatalf("openapi version %q", doc.OpenAPI)
	}
	routes := map[string]string{
		"/orders/quote": "post", "/orders": "post", "/orders/{id}": "get", "/orders/{id}/cancel": "post",
		"/admin/orders": "get", "/admin/orders/stats": "get",
	}
	for path, method := range routes {
		if _, ok := doc.Paths[path][method]; !ok {
			t.Errorf("openapi.json does not describe %s %s", strings.ToUpper(method), path)
		}
	}
}
