package config

import (
	"strings"
	"testing"
	"time"
)

func TestReaderUsesDefaultsWhenUnset(t *testing.T) {
	var r Reader
	if got := r.String("DASHLY_TEST_UNSET", "x"); got != "x" {
		t.Errorf("String = %q, want the default", got)
	}
	if got := r.Bool("DASHLY_TEST_UNSET", true); !got {
		t.Error("Bool ignored its default")
	}
	if got := r.Duration("DASHLY_TEST_UNSET", time.Minute); got != time.Minute {
		t.Errorf("Duration = %s, want the default", got)
	}
	if err := r.Err(); err != nil {
		t.Fatalf("unset optional values must not be errors: %v", err)
	}
}

func TestReaderParsesSetValues(t *testing.T) {
	t.Setenv("DASHLY_TEST_BOOL", "false")
	t.Setenv("DASHLY_TEST_DURATION", "90s")
	t.Setenv("DASHLY_TEST_REQUIRED", "here")
	var r Reader
	if r.Bool("DASHLY_TEST_BOOL", true) {
		t.Error("Bool did not read false")
	}
	if got := r.Duration("DASHLY_TEST_DURATION", time.Minute); got != 90*time.Second {
		t.Errorf("Duration = %s, want 90s", got)
	}
	if got := r.Required("DASHLY_TEST_REQUIRED"); got != "here" {
		t.Errorf("Required = %q", got)
	}
	if err := r.Err(); err != nil {
		t.Fatal(err)
	}
}

func TestReaderCollectsEveryProblem(t *testing.T) {
	t.Setenv("DASHLY_TEST_BOOL", "ture")
	t.Setenv("DASHLY_TEST_DURATION", "15 minutes")
	var r Reader
	if !r.Bool("DASHLY_TEST_BOOL", true) {
		t.Error("an invalid value should still return the default")
	}
	r.Duration("DASHLY_TEST_DURATION", time.Minute)
	r.Required("DASHLY_TEST_MISSING")
	r.Errorf("PORT must be a number")

	err := r.Err()
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, want := range []string{"DASHLY_TEST_BOOL", "DASHLY_TEST_DURATION", "DASHLY_TEST_MISSING", "PORT must be a number"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not mention %s", err, want)
		}
	}
}
