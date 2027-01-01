package config

import (
	"strings"
	"testing"
	"time"
)

func TestLoadDefaults(t *testing.T) {
	for key, v := range map[string]string{
		"DATABASE_URL": "postgres://orders@localhost/orders", "RABBITMQ_URL": "amqp://localhost",
		"AUTH_JWKS_URL": "http://auth/jwks", "RESTAURANT_URL": "http://restaurant",
		"INTERNAL_SERVICE_TOKEN": "internal-test-token",
	} {
		t.Setenv(key, v)
	}
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.Port != DefaultPort || c.PaymentTimeout != 15*time.Minute || c.RestaurantResponseTimeout != 5*time.Minute {
		t.Fatalf("unexpected defaults: %+v", c)
	}
}

func TestLoadReportsEveryProblem(t *testing.T) {
	for _, key := range []string{"DATABASE_URL", "RABBITMQ_URL", "AUTH_JWKS_URL", "RESTAURANT_URL", "INTERNAL_SERVICE_TOKEN"} {
		t.Setenv(key, "")
	}
	t.Setenv("PAYMENT_TIMEOUT", "15")
	t.Setenv("RESTAURANT_RESPONSE_TIMEOUT", "-1m")
	_, err := Load()
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, want := range []string{"DATABASE_URL", "RABBITMQ_URL", "AUTH_JWKS_URL", "RESTAURANT_URL", "INTERNAL_SERVICE_TOKEN", `PAYMENT_TIMEOUT must be a duration`, "must be positive"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error does not mention %q: %v", want, err)
		}
	}
}
