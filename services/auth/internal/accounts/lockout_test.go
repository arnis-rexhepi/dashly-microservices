package accounts

import (
	"testing"
	"time"
)

func failuresAgo(now time.Time, agos ...time.Duration) []time.Time {
	out := make([]time.Time, len(agos))
	for i, a := range agos {
		out[i] = now.Add(-a)
	}
	return out
}

func TestLockoutOpensBelowTheLimit(t *testing.T) {
	now := time.Now()
	var agos []time.Duration
	for i := range MaxFailedLogins - 1 {
		agos = append(agos, time.Duration(i)*time.Second)
	}
	if got := LockoutRemaining(failuresAgo(now, agos...), now); got != 0 {
		t.Fatalf("9 failures must not lock, got %s", got)
	}
}

func TestLockoutLocksAtTheLimitUntilTheTenthNewestAgesOut(t *testing.T) {
	now := time.Now()
	// Ten failures: the oldest 10 minutes ago, the rest within the last minute.
	agos := []time.Duration{10 * time.Minute}
	for i := range MaxFailedLogins - 1 {
		agos = append(agos, time.Duration(i)*time.Second)
	}
	got := LockoutRemaining(failuresAgo(now, agos...), now)
	if got != 5*time.Minute {
		t.Fatalf("lock should last until the oldest failure is 15 minutes old, got %s", got)
	}
}

func TestLockoutIgnoresFailuresOutsideTheWindow(t *testing.T) {
	now := time.Now()
	var agos []time.Duration
	for range MaxFailedLogins {
		agos = append(agos, 16*time.Minute)
	}
	if got := LockoutRemaining(failuresAgo(now, agos...), now); got != 0 {
		t.Fatalf("old failures must not lock, got %s", got)
	}
}

func TestLockoutWithMoreThanTheLimitUsesTheTenthNewest(t *testing.T) {
	now := time.Now()
	// Twelve failures, newest first: 0..11 minutes ago. The tenth newest is 9 minutes old.
	var agos []time.Duration
	for i := range 12 {
		agos = append(agos, time.Duration(i)*time.Minute)
	}
	if got := LockoutRemaining(failuresAgo(now, agos...), now); got != 6*time.Minute {
		t.Fatalf("got %s, want 6m", got)
	}
}
