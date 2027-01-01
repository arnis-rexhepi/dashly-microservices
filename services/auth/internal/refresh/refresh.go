// Package refresh creates opaque refresh tokens and decides what to do when one
// is presented.
//
// Each sign-in starts a token family. Every refresh replaces the token with a
// new one in the same family. If an old, already-replaced token shows up again,
// someone has a copy of it (a stolen cookie, for example), so the whole family is
// revoked and both the thief and the real user must sign in again.
package refresh

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"time"
)

// tokenBytes is 256 bits of randomness, far beyond guessing range.
const tokenBytes = 32

// New returns a fresh random token in base64url form and the hash to store.
// Only the hash goes into the database, so a leaked table cannot be replayed.
func New() (token string, hash []byte) {
	b := make([]byte, tokenBytes)
	_, _ = rand.Read(b) // crypto/rand.Read never fails on supported platforms
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, Hash(token)
}

// Hash returns the SHA-256 of a token. A plain hash is enough (no salt or slow
// hash) because the token is random and long, unlike a password.
func Hash(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// LooksValid rejects strings that cannot be one of our tokens before any
// database lookup.
func LooksValid(token string) bool {
	b, err := base64.RawURLEncoding.DecodeString(token)
	return err == nil && len(b) == tokenBytes
}

// Stored is the state of a refresh token row that matters for the decision.
type Stored struct {
	ExpiresAt  time.Time
	RevokedAt  *time.Time
	ReplacedBy *string
}

// Decision is what to do with a presented refresh token.
type Decision int

const (
	// Rotate means the token is good: issue a new one and retire this one.
	Rotate Decision = iota
	// Reject means the token is expired or was revoked (for example by logout).
	Reject
	// RevokeFamily means a token that was already rotated came back: treat it as theft.
	RevokeFamily
)

func (d Decision) String() string {
	switch d {
	case Rotate:
		return "rotate"
	case Reject:
		return "reject"
	default:
		return "revoke_family"
	}
}

// Decide applies the rotation rules to a stored token.
func Decide(t Stored, now time.Time) Decision {
	// Check reuse first: a rotated token is also revoked, but reuse must be
	// treated as theft rather than a plain expired session.
	if t.ReplacedBy != nil {
		return RevokeFamily
	}
	if t.RevokedAt != nil || !now.Before(t.ExpiresAt) {
		return Reject
	}
	return Rotate
}
