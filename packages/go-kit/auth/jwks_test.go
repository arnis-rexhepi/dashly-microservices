package auth

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func newKeyServer(t *testing.T) (ed25519.PrivateKey, *httptest.Server) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(JWKS{Keys: []JWK{{
			Kty: "OKP", Crv: "Ed25519", Kid: "k1", Alg: "EdDSA",
			X: base64.RawURLEncoding.EncodeToString(pub),
		}}})
	}))
	t.Cleanup(srv.Close)
	return priv, srv
}

func sign(t *testing.T, key ed25519.PrivateKey, kid string, mutate func(*Claims)) string {
	t.Helper()
	c := &Claims{
		RegisteredClaims: jwt.RegisteredClaims{
			Subject: "user-1", Issuer: Issuer, Audience: jwt.ClaimStrings{Audience},
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Minute)),
		},
		Role: "customer", Email: "a@b.c", Name: "Ana",
	}
	if mutate != nil {
		mutate(c)
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, c)
	tok.Header["kid"] = kid
	s, err := tok.SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestVerifyAcceptsValidToken(t *testing.T) {
	key, srv := newKeyServer(t)
	v := NewVerifier(srv.URL)
	claims, err := v.Verify(context.Background(), sign(t, key, "k1", nil))
	if err != nil {
		t.Fatal(err)
	}
	if claims.UserID() != "user-1" || claims.Role != "customer" {
		t.Fatalf("unexpected claims %+v", claims)
	}
}

func TestVerifyRejectsBadTokens(t *testing.T) {
	key, srv := newKeyServer(t)
	_, otherKey, _ := ed25519.GenerateKey(rand.Reader)
	cases := map[string]string{
		"expired":        sign(t, key, "k1", func(c *Claims) { c.ExpiresAt = jwt.NewNumericDate(time.Now().Add(-time.Hour)) }),
		"wrong audience": sign(t, key, "k1", func(c *Claims) { c.Audience = jwt.ClaimStrings{"someone-else"} }),
		"wrong issuer":   sign(t, key, "k1", func(c *Claims) { c.Issuer = "evil" }),
		"no role":        sign(t, key, "k1", func(c *Claims) { c.Role = "" }),
		"forged":         sign(t, otherKey, "k1", nil),
		"unknown kid":    sign(t, key, "nope", nil),
		"garbage":        "not-a-token",
	}
	for name, token := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := NewVerifier(srv.URL).Verify(context.Background(), token); err == nil {
				t.Fatal("expected the token to be rejected")
			}
		})
	}
}

func TestRequireChecksRole(t *testing.T) {
	key, srv := newKeyServer(t)
	v := NewVerifier(srv.URL)
	var got int
	onErr := func(w http.ResponseWriter, _ *http.Request, status int, _, _ string) {
		got = status
		w.WriteHeader(status)
	}
	h := v.Require(onErr, "admin")(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { got = 200 }))

	for _, tc := range []struct {
		name   string
		header string
		want   int
	}{
		{"missing token", "", http.StatusUnauthorized},
		{"wrong role", "Bearer " + sign(t, key, "k1", nil), http.StatusForbidden},
		{"admin", "Bearer " + sign(t, key, "k1", func(c *Claims) { c.Role = "admin" }), 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			h.ServeHTTP(httptest.NewRecorder(), req)
			if got != tc.want {
				t.Fatalf("got %d, want %d", got, tc.want)
			}
		})
	}
}
