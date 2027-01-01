package httpx

import (
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"net/http"
	"regexp"
	"runtime/debug"
	"strconv"
	"time"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	"dashly/kit/logx"
	"dashly/kit/metrics"
)

// Router wraps http.ServeMux so every route is traced and measured under its
// pattern (for example "GET /orders/{id}") instead of the raw URL.
type Router struct {
	mux     *http.ServeMux
	service string
	log     *slog.Logger
}

// NewRouter creates a router for the named service.
func NewRouter(service string, log *slog.Logger) *Router {
	return &Router{mux: http.NewServeMux(), service: service, log: log}
}

// Handle registers a handler for a method and path pattern such as "POST /orders".
func (rt *Router) Handle(pattern string, h http.Handler) {
	rt.mux.Handle(pattern, rt.instrument(pattern, h))
}

// HandleFunc registers a handler function for a pattern.
func (rt *Router) HandleFunc(pattern string, h http.HandlerFunc) {
	rt.Handle(pattern, h)
}

// Handler returns the full middleware chain around the mux.
func (rt *Router) Handler() http.Handler {
	var h http.Handler = rt.mux
	h = rt.recoverer(h)
	h = requestID(h)
	// Health probes and metric scrapes run every few seconds and would bury the
	// real traces, so they are not traced.
	return otelhttp.NewHandler(h, rt.service, otelhttp.WithFilter(func(r *http.Request) bool {
		return !isProbe(r.URL.Path)
	}))
}

func (rt *Router) instrument(pattern string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}

		// Name the span after the route pattern so Jaeger groups requests sensibly.
		span := trace.SpanFromContext(r.Context())
		span.SetName(pattern)
		span.SetAttributes(attribute.String("http.route", pattern))

		next.ServeHTTP(rec, r)

		status := strconv.Itoa(rec.status)
		metrics.HTTPDuration.WithLabelValues(r.Method, pattern, status).Observe(time.Since(start).Seconds())
		if !isProbe(r.URL.Path) {
			rt.log.InfoContext(r.Context(), "request",
				"method", r.Method, "route", pattern, "status", rec.status,
				"duration_ms", time.Since(start).Milliseconds())
		}
	})
}

func (rt *Router) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				rt.log.ErrorContext(r.Context(), "panic", "value", v, "stack", string(debug.Stack()))
				Error(w, r, http.StatusInternalServerError, "internal_error", "Something went wrong on our side.")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

var validRequestID = regexp.MustCompile(`^[A-Za-z0-9._-]{8,128}$`)

// requestID keeps the caller's X-Request-ID (set by the gateway) or creates one.
func requestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-ID")
		if !validRequestID.MatchString(id) {
			id = newID()
		}
		w.Header().Set("X-Request-ID", id)
		next.ServeHTTP(w, r.WithContext(logx.WithRequestID(r.Context(), id)))
	})
}

func newID() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func isProbe(path string) bool {
	return path == LivePath || path == ReadyPath || path == MetricsPath
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

// Unwrap lets http.ResponseController reach the original writer.
func (s *statusRecorder) Unwrap() http.ResponseWriter { return s.ResponseWriter }
