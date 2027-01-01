package config

import (
	"strings"
	"testing"
	"time"
)

func setRequired(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://auth@localhost/auth")
	t.Setenv("RABBITMQ_URL", "amqp://localhost")
}

func TestLoadDefaults(t *testing.T) {
	setRequired(t)
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.Port != DefaultPort || !c.CookieSecure || c.SeedDemoData ||
		c.AccessTokenTTL != 15*time.Minute || c.RefreshTokenTTL != 720*time.Hour {
		t.Fatalf("unexpected defaults: %+v", c)
	}
	if c.JWKSURL != "http://127.0.0.1:8081/.well-known/jwks.json" {
		t.Fatalf("JWKS URL %q", c.JWKSURL)
	}
}

func TestLoadReportsEveryProblem(t *testing.T) {
	t.Setenv("DATABASE_URL", "")
	t.Setenv("RABBITMQ_URL", "")
	t.Setenv("COOKIE_SECURE", "ture")
	t.Setenv("ACCESS_TOKEN_TTL", "15 minutes")
	t.Setenv("REFRESH_TOKEN_TTL", "30m")
	_, err := Load()
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, key := range []string{"DATABASE_URL", "RABBITMQ_URL", "COOKIE_SECURE", "ACCESS_TOKEN_TTL", "REFRESH_TOKEN_TTL"} {
		if !strings.Contains(err.Error(), key) {
			t.Errorf("error does not mention %s: %v", key, err)
		}
	}
}

func TestLoadNeedsDemoPasswordToSeed(t *testing.T) {
	setRequired(t)
	t.Setenv("SEED_DEMO_DATA", "true")
	t.Setenv("DEMO_USER_PASSWORD", "")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "DEMO_USER_PASSWORD") {
		t.Fatalf("got %v", err)
	}
}
