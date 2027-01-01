package accounts

import (
	"github.com/prometheus/client_golang/prometheus"

	"dashly/kit/metrics"
)

// Results recorded by the login counter.
const (
	loginSuccess            = "success"
	loginInvalidCredentials = "invalid_credentials"
	loginLocked             = "locked"
)

var (
	loginsTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "dashly_auth_logins_total",
		Help: "Sign-in attempts by result: success, invalid_credentials or locked.",
	}, []string{"result"})

	registrationsTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "dashly_auth_registrations_total",
		Help: "Accounts created through sign-up, by role.",
	}, []string{"role"})

	refreshReuseTotal = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "dashly_auth_refresh_reuse_detected_total",
		Help: "Already-rotated refresh tokens presented again; each one revoked a token family.",
	})
)

func init() {
	metrics.Registry.MustRegister(loginsTotal, registrationsTotal, refreshReuseTotal)
	// Start every series at zero so dashboards show a flat line instead of "no data".
	for _, r := range []string{loginSuccess, loginInvalidCredentials, loginLocked} {
		loginsTotal.WithLabelValues(r)
	}
	for _, r := range selfServiceRoles {
		registrationsTotal.WithLabelValues(r)
	}
}
