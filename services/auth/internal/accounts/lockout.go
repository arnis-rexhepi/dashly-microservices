package accounts

import (
	"slices"
	"time"
)

// Brute-force protection: after this many failed sign-ins for one email within
// the window, further attempts are refused until the oldest of them ages out.
const (
	MaxFailedLogins = 10
	LockoutWindow   = 15 * time.Minute
)

// LockoutRemaining returns how long sign-in stays locked, or zero when it is
// open. failures are the times of recent failed attempts for one email.
//
// The lock holds while at least MaxFailedLogins failures sit inside the window,
// so it lifts exactly when the MaxFailedLogins-th most recent one leaves it.
func LockoutRemaining(failures []time.Time, now time.Time) time.Duration {
	recent := make([]time.Time, 0, len(failures))
	for _, f := range failures {
		if now.Sub(f) < LockoutWindow {
			recent = append(recent, f)
		}
	}
	if len(recent) < MaxFailedLogins {
		return 0
	}
	slices.SortFunc(recent, func(a, b time.Time) int { return b.Compare(a) })
	return recent[MaxFailedLogins-1].Add(LockoutWindow).Sub(now)
}
