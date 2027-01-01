// Package config reads the auth service's settings from the environment.
package config

import (
	"time"

	"dashly/kit/config"
)

// DefaultPort is where the service listens when PORT is not set.
const DefaultPort = "8081"

// Config holds every setting the service needs.
type Config struct {
	Port            string
	DatabaseURL     string
	RabbitURL       string
	JWKSURL         string
	JWTPrivateKey   string
	CookieSecure    bool
	SeedDemoData    bool
	DemoPassword    string
	SeedFile        string
	AccessTokenTTL  time.Duration
	RefreshTokenTTL time.Duration
}

// Load reads the configuration and reports every problem at once.
func Load() (Config, error) {
	var env config.Reader
	c := Config{
		Port:          env.String("PORT", DefaultPort),
		DatabaseURL:   env.Required("DATABASE_URL"),
		RabbitURL:     env.Required("RABBITMQ_URL"),
		JWTPrivateKey: env.String("JWT_PRIVATE_KEY_PEM", ""),
		CookieSecure:  env.Bool("COOKIE_SECURE", true),
		SeedDemoData:  env.Bool("SEED_DEMO_DATA", false),
		DemoPassword:  env.String("DEMO_USER_PASSWORD", ""),
		// The default works when running from services/auth; the image sets its own path.
		SeedFile:        env.String("SEED_FILE", "../../seed/demo-data.json"),
		AccessTokenTTL:  env.Duration("ACCESS_TOKEN_TTL", 15*time.Minute),
		RefreshTokenTTL: env.Duration("REFRESH_TOKEN_TTL", 720*time.Hour),
	}
	// The service checks its own tokens (for /auth/me) through the same JWKS
	// endpoint as everyone else, so by default it asks itself.
	c.JWKSURL = env.String("AUTH_JWKS_URL", "http://127.0.0.1:"+c.Port+"/.well-known/jwks.json")

	if c.AccessTokenTTL < time.Minute || c.AccessTokenTTL > time.Hour {
		env.Errorf("ACCESS_TOKEN_TTL must be between 1m and 1h, got %s", c.AccessTokenTTL)
	}
	if c.RefreshTokenTTL < time.Hour {
		env.Errorf("REFRESH_TOKEN_TTL must be at least 1h, got %s", c.RefreshTokenTTL)
	}
	if c.SeedDemoData && c.DemoPassword == "" {
		env.Errorf("SEED_DEMO_DATA=true needs DEMO_USER_PASSWORD")
	}
	return c, env.Err()
}
