// Package restaurant asks the restaurant service to price an order. The order
// service never trusts prices sent by the browser; the restaurant's menu is the
// only source of truth.
package restaurant

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"strings"
	"time"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"

	"dashly/contracts"
	"dashly/kit/httpx"
	"dashly/kit/logx"
)

// QuoteRequest is the body of POST /internal/quotes.
type QuoteRequest struct {
	RestaurantID string      `json:"restaurantId"`
	Items        []QuoteItem `json:"items"`
}

// QuoteItem is one menu item and how many of it.
type QuoteItem struct {
	MenuItemID string `json:"menuItemId"`
	Quantity   int    `json:"quantity"`
}

// Quote is the restaurant's answer: current prices and the restaurant's terms.
type Quote struct {
	Restaurant Restaurant `json:"restaurant"`
	Lines      []Line     `json:"lines"`
	Subtotal   int64      `json:"subtotal"`
}

// Restaurant is the part of the restaurant the order needs.
type Restaurant struct {
	ID                string            `json:"id"`
	Name              string            `json:"name"`
	Address           contracts.Address `json:"address"`
	IsOpen            bool              `json:"isOpen"`
	IsAcceptingOrders bool              `json:"isAcceptingOrders"`
	DeliveryFee       int64             `json:"deliveryFee"`
	MinOrder          int64             `json:"minOrder"`
	Currency          string            `json:"currency"`
}

// Line is one priced menu item.
type Line struct {
	MenuItemID string `json:"menuItemId"`
	Name       string `json:"name"`
	UnitPrice  int64  `json:"unitPrice"`
	Quantity   int    `json:"quantity"`
	LineTotal  int64  `json:"lineTotal"`
}

// TokenHeader carries the shared internal key. The restaurant service refuses
// quote requests without it, so only our own services can ask for prices.
const TokenHeader = "X-Internal-Token"

// ErrUnavailable means the restaurant service could not be reached in time.
// The API answers 503 so the customer can simply try again.
var ErrUnavailable = errors.New("restaurant service is unavailable")

// RejectedError is a business answer from the restaurant service, such as
// "restaurant closed" or "item unavailable", passed on to the customer as is.
type RejectedError struct {
	Status  int
	Code    string
	Message string
	Fields  map[string]string
}

func (e *RejectedError) Error() string {
	return fmt.Sprintf("restaurant service rejected the quote: %d %s", e.Status, e.Code)
}

// Options tune the client. Zero values fall back to the production defaults.
type Options struct {
	AttemptTimeout   time.Duration
	MaxAttempts      int
	BaseBackoff      time.Duration
	BreakerThreshold int
	BreakerCooldown  time.Duration
	Now              func() time.Time
}

// Client calls the restaurant service with timeouts, retries and a circuit breaker.
type Client struct {
	baseURL string
	token   string
	http    *http.Client
	breaker *Breaker
	opts    Options
	log     *slog.Logger
}

// New creates a client for the restaurant service at baseURL that proves who it
// is with the shared internal token.
func New(baseURL, token string, opts Options, log *slog.Logger) *Client {
	if opts.AttemptTimeout == 0 {
		opts.AttemptTimeout = 2 * time.Second
	}
	if opts.MaxAttempts == 0 {
		opts.MaxAttempts = 3
	}
	if opts.BaseBackoff == 0 {
		opts.BaseBackoff = 100 * time.Millisecond
	}
	if opts.BreakerThreshold == 0 {
		opts.BreakerThreshold = 5
	}
	if opts.BreakerCooldown == 0 {
		opts.BreakerCooldown = 10 * time.Second
	}
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/"),
		token:   token,
		// The otelhttp transport adds the traceparent header, so the restaurant
		// service's spans join the same trace as the customer's request.
		http:    &http.Client{Transport: otelhttp.NewTransport(http.DefaultTransport)},
		breaker: NewBreaker(opts.BreakerThreshold, opts.BreakerCooldown, opts.Now),
		opts:    opts,
		log:     log,
	}
}

// Breaker exposes the circuit breaker so its state can be inspected.
func (c *Client) Breaker() *Breaker { return c.breaker }

// Quote prices the items at the restaurant. It retries network errors and 5xx
// answers with exponential backoff; 4xx answers are final.
func (c *Client) Quote(ctx context.Context, req QuoteRequest) (Quote, error) {
	body, err := json.Marshal(req)
	if err != nil {
		return Quote{}, err
	}
	var lastErr error
	for attempt := 1; attempt <= c.opts.MaxAttempts; attempt++ {
		if attempt > 1 {
			if err := sleep(ctx, c.backoff(attempt-1)); err != nil {
				return Quote{}, err
			}
		}
		if !c.breaker.Allow() {
			return Quote{}, fmt.Errorf("%w: circuit breaker is open", ErrUnavailable)
		}
		quote, retryable, err := c.attempt(ctx, body)
		switch {
		case err == nil:
			c.breaker.Success()
			return quote, nil
		case ctx.Err() != nil:
			// The caller gave up (for example the customer left); not the service's fault.
			c.breaker.Abandon()
			return Quote{}, ctx.Err()
		case !retryable:
			// The service answered, so it is healthy even if the answer is "no".
			c.breaker.Success()
			return Quote{}, err
		}
		c.breaker.Failure()
		lastErr = err
		c.log.WarnContext(ctx, "restaurant quote failed", "attempt", attempt, "error", err)
	}
	return Quote{}, fmt.Errorf("%w: %v", ErrUnavailable, lastErr)
}

// attempt makes one HTTP call. retryable tells whether trying again may help.
func (c *Client) attempt(ctx context.Context, body []byte) (q Quote, retryable bool, err error) {
	ctx, cancel := context.WithTimeout(ctx, c.opts.AttemptTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/internal/quotes", bytes.NewReader(body))
	if err != nil {
		return Quote{}, false, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set(TokenHeader, c.token)
	if id := logx.RequestID(ctx); id != "" {
		req.Header.Set("X-Request-ID", id)
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return Quote{}, true, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return Quote{}, true, err
	}

	switch {
	case resp.StatusCode == http.StatusOK:
		if err := json.Unmarshal(raw, &q); err != nil {
			return Quote{}, false, fmt.Errorf("decode quote: %w", err)
		}
		return q, false, nil
	case resp.StatusCode >= 500:
		return Quote{}, true, fmt.Errorf("restaurant service answered %d", resp.StatusCode)
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusUnprocessableEntity:
		var e httpx.ErrorBody
		_ = json.Unmarshal(raw, &e)
		return Quote{}, false, &RejectedError{
			Status: resp.StatusCode, Code: e.Error.Code, Message: e.Error.Message, Fields: e.Error.Fields,
		}
	default:
		return Quote{}, false, fmt.Errorf("unexpected answer %d from the restaurant service", resp.StatusCode)
	}
}

// backoff doubles the wait after every failed attempt and adds random jitter, so
// many orders failing at once do not all retry in the same instant.
func (c *Client) backoff(failed int) time.Duration {
	d := c.opts.BaseBackoff << (failed - 1)
	return d/2 + rand.N(d/2+1)
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
