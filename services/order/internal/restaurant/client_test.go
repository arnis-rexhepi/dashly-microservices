package restaurant

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"dashly/kit/logx"
)

const okQuote = `{
  "restaurant": {"id": "a3bb189e-8bf9-4888-9912-ace4e6543002", "name": "Qebaptore te Sheshi",
    "address": {"line": "Rr. Garibaldi 8, Prishtinë", "location": {"lat": 42.6608, "lng": 21.1641}},
    "isOpen": true, "isAcceptingOrders": true, "deliveryFee": 100, "minOrder": 500,
    "currency": "EUR", "prepTimeMinutes": 20},
  "lines": [{"menuItemId": "9b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b", "name": "Qebapa, 10 pieces", "unitPrice": 400, "quantity": 2, "lineTotal": 800}],
  "subtotal": 800
}`

var testReq = QuoteRequest{
	RestaurantID: "a3bb189e-8bf9-4888-9912-ace4e6543002",
	Items:        []QuoteItem{{MenuItemID: "9b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b", Quantity: 2}},
}

// fakeRestaurant answers with the statuses in order, then repeats the last one.
func fakeRestaurant(t *testing.T, statuses ...int) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := int(hits.Add(1))
		status := statuses[min(n, len(statuses))-1]
		if r.URL.Path != "/internal/quotes" || r.Method != http.MethodPost {
			t.Errorf("unexpected call %s %s", r.Method, r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		switch status {
		case http.StatusOK:
			_, _ = w.Write([]byte(okQuote))
		case http.StatusUnprocessableEntity:
			_, _ = w.Write([]byte(`{"error":{"code":"item_unavailable","message":"Sold out.","fields":{"items.0.menuItemId":"sold out"}}}`))
		case http.StatusNotFound:
			_, _ = w.Write([]byte(`{"error":{"code":"restaurant_not_found","message":"No such restaurant."}}`))
		default:
			_, _ = w.Write([]byte(`{"error":{"code":"internal_error","message":"boom"}}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv, &hits
}

const testToken = "internal-test-token"

func fastOptions() Options {
	return Options{AttemptTimeout: 200 * time.Millisecond, BaseBackoff: time.Millisecond}
}

func newTestClient(url string, opts Options) *Client {
	return New(url, testToken, opts, slog.New(slog.DiscardHandler))
}

func TestQuoteSucceedsAndSendsRequestID(t *testing.T) {
	var gotID, gotToken string
	var gotBody QuoteRequest
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotID = r.Header.Get("X-Request-ID")
		gotToken = r.Header.Get(TokenHeader)
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		_, _ = w.Write([]byte(okQuote))
	}))
	defer srv.Close()

	ctx := logx.WithRequestID(context.Background(), "req-abcdefgh")
	q, err := newTestClient(srv.URL, fastOptions()).Quote(ctx, testReq)
	if err != nil {
		t.Fatal(err)
	}
	if q.Subtotal != 800 || q.Restaurant.DeliveryFee != 100 || len(q.Lines) != 1 || q.Restaurant.Address.Location.Lat != 42.6608 {
		t.Fatalf("quote decoded wrongly: %+v", q)
	}
	if gotID != "req-abcdefgh" {
		t.Fatalf("X-Request-ID %q was not forwarded", gotID)
	}
	if gotToken != testToken {
		t.Fatalf("internal token %q was not sent", gotToken)
	}
	if gotBody.RestaurantID != testReq.RestaurantID || gotBody.Items[0].Quantity != 2 {
		t.Fatalf("request body sent wrongly: %+v", gotBody)
	}
}

func TestRetriesServerErrorsThenSucceeds(t *testing.T) {
	srv, hits := fakeRestaurant(t, 503, 500, 200)
	if _, err := newTestClient(srv.URL, fastOptions()).Quote(context.Background(), testReq); err != nil {
		t.Fatalf("expected success on the third attempt: %v", err)
	}
	if hits.Load() != 3 {
		t.Fatalf("got %d calls, want 3", hits.Load())
	}
}

func TestGivesUpAfterThreeAttempts(t *testing.T) {
	srv, hits := fakeRestaurant(t, 502)
	_, err := newTestClient(srv.URL, fastOptions()).Quote(context.Background(), testReq)
	if !errors.Is(err, ErrUnavailable) {
		t.Fatalf("got %v, want ErrUnavailable", err)
	}
	if hits.Load() != 3 {
		t.Fatalf("got %d calls, want 3", hits.Load())
	}
}

func TestClientErrorsAreNotRetried(t *testing.T) {
	cases := []struct {
		status int
		code   string
	}{
		{http.StatusUnprocessableEntity, "item_unavailable"},
		{http.StatusNotFound, "restaurant_not_found"},
	}
	for _, tc := range cases {
		t.Run(tc.code, func(t *testing.T) {
			srv, hits := fakeRestaurant(t, tc.status)
			_, err := newTestClient(srv.URL, fastOptions()).Quote(context.Background(), testReq)
			var rejected *RejectedError
			if !errors.As(err, &rejected) || rejected.Status != tc.status || rejected.Code != tc.code {
				t.Fatalf("got %v, want a RejectedError %d %s", err, tc.status, tc.code)
			}
			if hits.Load() != 1 {
				t.Fatalf("a 4xx must not be retried, got %d calls", hits.Load())
			}
			if tc.code == "item_unavailable" && rejected.Fields["items.0.menuItemId"] == "" {
				t.Fatal("field errors were not passed on")
			}
		})
	}
}

func TestTimeoutIsRetriedAndReportedUnavailable(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		_, _ = io.Copy(io.Discard, r.Body)
		select {
		case <-r.Context().Done():
		case <-time.After(time.Second):
		}
	}))
	defer srv.Close()

	opts := fastOptions()
	opts.AttemptTimeout = 30 * time.Millisecond
	start := time.Now()
	_, err := newTestClient(srv.URL, opts).Quote(context.Background(), testReq)
	if !errors.Is(err, ErrUnavailable) {
		t.Fatalf("got %v, want ErrUnavailable", err)
	}
	if hits.Load() != 3 {
		t.Fatalf("got %d calls, want 3", hits.Load())
	}
	if time.Since(start) > 900*time.Millisecond {
		t.Fatal("the per-attempt timeout was not applied")
	}
}

// fakeClock is a clock the test moves by hand.
type fakeClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func TestBreakerOpensAndRecovers(t *testing.T) {
	var failing atomic.Bool
	failing.Store(true)
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		if failing.Load() {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		_, _ = w.Write([]byte(okQuote))
	}))
	defer srv.Close()

	clock := &fakeClock{now: time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)}
	opts := fastOptions()
	opts.Now = clock.Now
	client := newTestClient(srv.URL, opts)
	ctx := context.Background()

	// Two calls of three attempts: the fifth failure opens the breaker, so the
	// sixth attempt is never sent.
	_, _ = client.Quote(ctx, testReq)
	_, err := client.Quote(ctx, testReq)
	if !errors.Is(err, ErrUnavailable) || !client.Breaker().Open() {
		t.Fatalf("breaker should be open after 5 failures (err %v)", err)
	}
	if hits.Load() != 5 {
		t.Fatalf("got %d calls, want 5", hits.Load())
	}

	// While open, calls fail fast without touching the service.
	if _, err := client.Quote(ctx, testReq); !errors.Is(err, ErrUnavailable) || hits.Load() != 5 {
		t.Fatalf("open breaker let a call through (err %v, calls %d)", err, hits.Load())
	}

	// After the cooldown one trial call goes out; if it fails the breaker opens again.
	clock.Advance(10 * time.Second)
	if _, err := client.Quote(ctx, testReq); !errors.Is(err, ErrUnavailable) || hits.Load() != 6 {
		t.Fatalf("half-open breaker should send exactly one trial (err %v, calls %d)", err, hits.Load())
	}
	if !client.Breaker().Open() {
		t.Fatal("a failed trial must open the breaker again")
	}

	// The service recovers: the next trial succeeds and closes the breaker.
	failing.Store(false)
	clock.Advance(10 * time.Second)
	if _, err := client.Quote(ctx, testReq); err != nil {
		t.Fatalf("trial call after recovery failed: %v", err)
	}
	if client.Breaker().Open() {
		t.Fatal("breaker should be closed after a successful trial")
	}
	if _, err := client.Quote(ctx, testReq); err != nil {
		t.Fatalf("closed breaker should let calls through: %v", err)
	}
}

func TestHalfOpenAllowsOnlyOneTrial(t *testing.T) {
	clock := &fakeClock{now: time.Now()}
	b := NewBreaker(1, time.Second, clock.Now)
	b.Failure()
	clock.Advance(time.Second)
	if !b.Allow() {
		t.Fatal("first call after the cooldown should be the trial")
	}
	if b.Allow() {
		t.Fatal("a second call must wait for the trial to finish")
	}
	b.Abandon()
	if !b.Allow() {
		t.Fatal("an abandoned trial must free the slot")
	}
}

func TestCallerCancellationDoesNotCountAsFailure(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Read the body first: the server only notices a closed connection after that.
		_, _ = io.Copy(io.Discard, r.Body)
		select {
		case <-r.Context().Done():
		case <-time.After(2 * time.Second):
		}
	}))
	defer srv.Close()
	client := newTestClient(srv.URL, Options{AttemptTimeout: time.Second, BaseBackoff: time.Millisecond, BreakerThreshold: 1})

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, err := client.Quote(ctx, testReq); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("got %v, want the caller's deadline error", err)
	}
	if client.Breaker().Open() {
		t.Fatal("the caller giving up must not open the breaker")
	}
}
