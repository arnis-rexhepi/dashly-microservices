// Package config reads settings from environment variables with safe defaults.
package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"time"
)

// String returns the variable, or def when it is unset or empty.
func String(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// Reader reads typed settings and collects every missing or invalid value, so a
// service can report all of its configuration problems at once. An unset
// variable falls back to its default; a set but unreadable one is an error,
// because silently using the default hides typos such as COOKIE_SECURE=ture.
type Reader struct {
	errs []error
}

// String returns the variable, or def when it is unset or empty.
func (r *Reader) String(key, def string) string { return String(key, def) }

// Required returns the variable and records an error when it is unset or empty.
func (r *Reader) Required(key string) string {
	v := os.Getenv(key)
	if v == "" {
		r.errs = append(r.errs, fmt.Errorf("missing required environment variable %s", key))
	}
	return v
}

// Bool returns the variable parsed as a bool ("true", "false", "1", "0"...), or def when unset.
func (r *Reader) Bool(key string, def bool) bool {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		r.Errorf("%s must be true or false, got %q", key, v)
		return def
	}
	return b
}

// Duration returns the variable parsed as a Go duration such as "15m", or def when unset.
func (r *Reader) Duration(key string, def time.Duration) time.Duration {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		r.Errorf("%s must be a duration such as 15m or 1h, got %q", key, v)
		return def
	}
	return d
}

// Errorf records a problem found by the service's own rules, such as a value out of range.
func (r *Reader) Errorf(format string, args ...any) {
	r.errs = append(r.errs, fmt.Errorf(format, args...))
}

// Err returns every recorded problem joined into one error, or nil when there are none.
func (r *Reader) Err() error { return errors.Join(r.errs...) }
