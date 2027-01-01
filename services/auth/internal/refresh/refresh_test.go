package refresh

import (
	"bytes"
	"testing"
	"time"
)

func TestNewTokenIsRandomAndHashed(t *testing.T) {
	a, ha := New()
	b, hb := New()
	if a == b || bytes.Equal(ha, hb) {
		t.Fatal("two tokens must differ")
	}
	if len(a) != 43 {
		t.Fatalf("32 bytes in base64url should be 43 characters, got %d", len(a))
	}
	if !bytes.Equal(Hash(a), ha) {
		t.Fatal("hash must be reproducible from the token")
	}
	if bytes.Contains(ha, []byte(a)) {
		t.Fatal("the stored hash must not contain the token")
	}
	if !LooksValid(a) {
		t.Fatal("a fresh token must look valid")
	}
}

func TestLooksValidRejectsGarbage(t *testing.T) {
	for _, s := range []string{"", "short", "not base64 !!!", "QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE="} {
		if LooksValid(s) {
			t.Errorf("%q should not look valid", s)
		}
	}
}

func TestDecide(t *testing.T) {
	now := time.Now()
	later := now.Add(time.Hour)
	earlier := now.Add(-time.Hour)
	next := "next-id"

	cases := []struct {
		name string
		in   Stored
		want Decision
	}{
		{"fresh token rotates", Stored{ExpiresAt: later}, Rotate},
		{"expired token is rejected", Stored{ExpiresAt: earlier}, Reject},
		{"expiring this instant is rejected", Stored{ExpiresAt: now}, Reject},
		{"logged-out token is rejected", Stored{ExpiresAt: later, RevokedAt: &earlier}, Reject},
		{"rotated token is reuse", Stored{ExpiresAt: later, RevokedAt: &earlier, ReplacedBy: &next}, RevokeFamily},
		{"expired rotated token is still reuse", Stored{ExpiresAt: earlier, RevokedAt: &earlier, ReplacedBy: &next}, RevokeFamily},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := Decide(c.in, now); got != c.want {
				t.Fatalf("got %s, want %s", got, c.want)
			}
		})
	}
}
