// Package config reads the order service's settings from the environment.
package config

import (
	"time"

	kitconfig "dashly/kit/config"
)

// DefaultPort is where the service listens when PORT is not set.
const DefaultPort = "8083"

// Config is every setting the order service needs.
type Config struct {
	Port          string
	DatabaseURL   string
	RabbitMQURL   string
	JWKSURL       string
	RestaurantURL string
	// InternalToken proves to the restaurant service that a quote request comes from us.
	InternalToken string
	// PaymentTimeout is how long a customer has to pay before the order is cancelled.
	PaymentTimeout time.Duration
	// RestaurantResponseTimeout is how long a restaurant has to accept a paid order.
	RestaurantResponseTimeout time.Duration
	// TimerInterval is how often the saga looks for overdue orders.
	TimerInterval time.Duration
}

// Load reads the configuration and reports every missing or invalid value at once.
func Load() (Config, error) {
	var env kitconfig.Reader
	c := Config{
		Port:                      env.String("PORT", DefaultPort),
		DatabaseURL:               env.Required("DATABASE_URL"),
		RabbitMQURL:               env.Required("RABBITMQ_URL"),
		JWKSURL:                   env.Required("AUTH_JWKS_URL"),
		RestaurantURL:             env.Required("RESTAURANT_URL"),
		InternalToken:             env.Required("INTERNAL_SERVICE_TOKEN"),
		PaymentTimeout:            env.Duration("PAYMENT_TIMEOUT", 15*time.Minute),
		RestaurantResponseTimeout: env.Duration("RESTAURANT_RESPONSE_TIMEOUT", 5*time.Minute),
		TimerInterval:             5 * time.Second,
	}
	if c.PaymentTimeout <= 0 || c.RestaurantResponseTimeout <= 0 {
		env.Errorf("PAYMENT_TIMEOUT and RESTAURANT_RESPONSE_TIMEOUT must be positive durations such as 15m")
	}
	return c, env.Err()
}
