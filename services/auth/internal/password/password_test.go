package password

import (
	"strings"
	"testing"
)

// cheap keeps the tests fast; the format and logic are the same as in production.
var cheap = Params{Memory: 64, Time: 1, Threads: 1, SaltLen: 16, KeyLen: 32}

func TestHashAndVerify(t *testing.T) {
	h := NewHasher(cheap)
	encoded := h.Hash("correct horse battery")

	if !strings.HasPrefix(encoded, "$argon2id$v=19$m=64,t=1,p=1$") {
		t.Fatalf("unexpected encoding %q", encoded)
	}
	ok, err := h.Verify(encoded, "correct horse battery")
	if err != nil || !ok {
		t.Fatalf("right password rejected: ok=%v err=%v", ok, err)
	}
	ok, err = h.Verify(encoded, "correct horse batterY")
	if err != nil || ok {
		t.Fatalf("wrong password accepted: ok=%v err=%v", ok, err)
	}
}

func TestSamePasswordGetsDifferentSalts(t *testing.T) {
	h := NewHasher(cheap)
	if h.Hash("same password") == h.Hash("same password") {
		t.Fatal("two hashes of the same password must differ")
	}
}

func TestVerifyUsesParamsStoredInTheHash(t *testing.T) {
	old := NewHasher(cheap).Hash("long enough password")
	stronger := NewHasher(Params{Memory: 128, Time: 2, Threads: 1, SaltLen: 16, KeyLen: 32})

	ok, err := stronger.Verify(old, "long enough password")
	if err != nil || !ok {
		t.Fatalf("hash made with old params must still verify: ok=%v err=%v", ok, err)
	}
	if !stronger.NeedsRehash(old) {
		t.Fatal("hash with old params should need a rehash")
	}
	if stronger.NeedsRehash(stronger.Hash("x")) {
		t.Fatal("hash with current params should not need a rehash")
	}
}

func TestVerifyRejectsMalformedHashes(t *testing.T) {
	h := NewHasher(cheap)
	cases := []string{
		"",
		"plaintext",
		"$argon2i$v=19$m=64,t=1,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA",
		"$argon2id$v=18$m=64,t=1,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA",
		"$argon2id$v=19$m=99999999,t=1,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA",
		"$argon2id$v=19$m=64,t=1,p=1$!!$aGFzaGhhc2hoYXNoaGFzaA",
	}
	for _, c := range cases {
		if _, err := h.Verify(c, "whatever"); err == nil {
			t.Errorf("expected an error for %q", c)
		}
	}
}

func TestDefaultParamsMatchOWASP(t *testing.T) {
	if DefaultParams.Memory != 19456 || DefaultParams.Time != 2 || DefaultParams.Threads != 1 {
		t.Fatalf("defaults drifted from the OWASP recommendation: %+v", DefaultParams)
	}
}
