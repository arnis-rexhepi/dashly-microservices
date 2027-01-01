package httpx

import (
	"context"
	"net/http"
	"sync"
	"time"
)

// Paths of the probes and the metrics endpoint. They are polled every few
// seconds, so the router neither traces nor logs them.
const (
	LivePath    = "/health/live"
	ReadyPath   = "/health/ready"
	MetricsPath = "/metrics"
)

// Check reports whether one dependency (database, broker...) is usable.
type Check func(ctx context.Context) error

// CheckResult is one dependency's state in the readiness response.
type CheckResult struct {
	Status    string `json:"status"`
	LatencyMs int64  `json:"latencyMs"`
	Error     string `json:"error,omitempty"`
}

// HealthResponse is returned by /health/ready.
type HealthResponse struct {
	Status  string                 `json:"status"`
	Service string                 `json:"service"`
	Version string                 `json:"version"`
	Checks  map[string]CheckResult `json:"checks"`
}

// RegisterHealth adds /health/live (the process runs) and /health/ready (its
// dependencies answer). Kubernetes uses the first to restart and the second to route traffic.
func (rt *Router) RegisterHealth(version string, checks map[string]Check) {
	rt.HandleFunc("GET "+LivePath, func(w http.ResponseWriter, _ *http.Request) {
		JSON(w, http.StatusOK, map[string]string{"status": "up"})
	})
	rt.HandleFunc("GET "+ReadyPath, func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()

		res := HealthResponse{Status: "up", Service: rt.service, Version: version, Checks: map[string]CheckResult{}}
		var mu sync.Mutex
		var wg sync.WaitGroup
		for name, check := range checks {
			wg.Go(func() {
				start := time.Now()
				err := check(ctx)
				result := CheckResult{Status: "up", LatencyMs: time.Since(start).Milliseconds()}
				if err != nil {
					result.Status, result.Error = "down", err.Error()
				}
				mu.Lock()
				res.Checks[name] = result
				if err != nil {
					res.Status = "down"
				}
				mu.Unlock()
			})
		}
		wg.Wait()

		status := http.StatusOK
		if res.Status != "up" {
			status = http.StatusServiceUnavailable
		}
		JSON(w, status, res)
	})
}

// Healthcheck asks the service listening on port of this machine whether it is
// alive and returns the exit code for the process: 0 when it is, 1 otherwise.
// The distroless images have no shell or curl, so Docker's health check runs the
// service binary with a "healthcheck" argument, which calls this.
func Healthcheck(port string) int {
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + LivePath)
	if err != nil {
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
