package tokens

import (
	"context"
	"crypto/ecdh"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"dashly/kit/auth"
)

func jwksServer(t *testing.T, keys ...ed25519.PublicKey) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(BuildJWKS(keys))
	}))
	t.Cleanup(srv.Close)
	return srv
}

func mustKey(t *testing.T) SigningKey {
	t.Helper()
	k, err := GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	return k
}

var ana = Subject{UserID: "7c9e6679-7425-40de-944b-e07fc1f90ae7", Email: "ana@example.com", Name: "Ana", Role: "customer"}

// The real proof that other services accept our tokens: the shared kit verifier,
// fed by our JWKS, must verify what we sign.
func TestIssuedTokenVerifiesWithKitVerifier(t *testing.T) {
	key := mustKey(t)
	token, err := NewIssuer(key, 15*time.Minute).Issue(ana)
	if err != nil {
		t.Fatal(err)
	}
	claims, err := auth.NewVerifier(jwksServer(t, key.Public).URL).Verify(context.Background(), token)
	if err != nil {
		t.Fatalf("kit verifier rejected our token: %v", err)
	}
	if claims.UserID() != ana.UserID || claims.Email != ana.Email || claims.Name != ana.Name || claims.Role != ana.Role {
		t.Fatalf("claims lost data: %+v", claims)
	}
}

func TestTokenHeaderAndClaimsMatchContract(t *testing.T) {
	key := mustKey(t)
	iss := NewIssuer(key, 15*time.Minute)
	fixed := time.Unix(1_800_000_000, 0)
	iss.now = func() time.Time { return fixed }
	token, err := iss.Issue(ana)
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("not a JWS: %q", token)
	}
	var header map[string]any
	decodePart(t, parts[0], &header)
	if header["alg"] != "EdDSA" || header["kid"] != key.ID || header["typ"] != "JWT" {
		t.Fatalf("unexpected header %v", header)
	}
	var claims map[string]any
	decodePart(t, parts[1], &claims)
	want := map[string]any{
		"sub": ana.UserID, "email": ana.Email, "name": ana.Name, "role": ana.Role,
		"iss": "dashly-auth", "aud": "dashly",
		"iat": float64(fixed.Unix()), "exp": float64(fixed.Add(15 * time.Minute).Unix()),
	}
	if len(claims) != len(want) {
		t.Fatalf("claims %v, want exactly %v", claims, want)
	}
	for k, v := range want {
		if claims[k] != v {
			t.Errorf("claim %s = %v, want %v", k, claims[k], v)
		}
	}
}

func TestVerifierRejectsTokensFromOtherKeysAndExpiredTokens(t *testing.T) {
	published, other := mustKey(t), mustKey(t)
	v := auth.NewVerifier(jwksServer(t, published.Public).URL)

	forged, _ := NewIssuer(other, time.Minute).Issue(ana)
	if _, err := v.Verify(context.Background(), forged); err == nil {
		t.Fatal("token signed by an unpublished key must be rejected")
	}

	old := NewIssuer(published, time.Minute)
	old.now = func() time.Time { return time.Now().Add(-time.Hour) }
	expired, _ := old.Issue(ana)
	if _, err := v.Verify(context.Background(), expired); err == nil {
		t.Fatal("expired token must be rejected")
	}
}

func TestRotationKeepsOldTokensValid(t *testing.T) {
	oldKey, newKey := mustKey(t), mustKey(t)
	v := auth.NewVerifier(jwksServer(t, newKey.Public, oldKey.Public).URL)
	for _, k := range []SigningKey{oldKey, newKey} {
		tok, _ := NewIssuer(k, time.Minute).Issue(ana)
		if _, err := v.Verify(context.Background(), tok); err != nil {
			t.Fatalf("token from key %s rejected: %v", k.ID, err)
		}
	}
}

func TestJWKSEncoding(t *testing.T) {
	key := mustKey(t)
	set := BuildJWKS([]ed25519.PublicKey{key.Public, key.Public})
	if len(set.Keys) != 1 {
		t.Fatalf("duplicates must be dropped, got %d keys", len(set.Keys))
	}
	jwk := set.Keys[0]
	if jwk.Kty != "OKP" || jwk.Crv != "Ed25519" || jwk.Alg != "EdDSA" || jwk.Use != "sig" || jwk.Kid != key.ID {
		t.Fatalf("unexpected JWK %+v", jwk)
	}
	raw, err := base64.RawURLEncoding.DecodeString(jwk.X)
	if err != nil || !ed25519.PublicKey(raw).Equal(key.Public) {
		t.Fatal("x must be the raw public key in unpadded base64url")
	}
	body, _ := json.Marshal(set)
	if strings.Contains(string(body), `"d"`) {
		t.Fatal("JWKS must never contain private key material")
	}
}

// Test vector from RFC 8037, appendix A.3.
func TestKeyIDIsRFC7638Thumbprint(t *testing.T) {
	x, _ := base64.RawURLEncoding.DecodeString("11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo")
	if got := KeyID(x); got != "kPrK_qmxVWaYVA9wwBF6Iuo3vVzz7TxHCTwXBygrS4k" {
		t.Fatalf("thumbprint %s", got)
	}
}

func TestParsePrivateKeyPEM(t *testing.T) {
	key := mustKey(t)
	der, err := key.MarshalPrivateKeyDER()
	if err != nil {
		t.Fatal(err)
	}
	pemText := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))

	for name, input := range map[string]string{
		"multi-line":      pemText,
		"escaped newline": strings.ReplaceAll(strings.TrimSpace(pemText), "\n", `\n`),
	} {
		got, err := ParsePrivateKeyPEM(input)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got.ID != key.ID || !got.Public.Equal(key.Public) {
			t.Fatalf("%s: parsed a different key", name)
		}
	}
	if _, err := ParsePrivateKeyPEM("not a key"); err == nil {
		t.Fatal("garbage must be rejected")
	}
}

func TestParsePrivateKeyRejectsOtherKeyTypes(t *testing.T) {
	// A PKCS#8 blob that is not Ed25519 (here: X25519, used for key exchange).
	x25519, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, _ := x509.MarshalPKCS8PrivateKey(x25519)
	if _, err := ParsePrivateKeyDER(der); err == nil {
		t.Fatal("non-Ed25519 keys must be rejected")
	}
}

func decodePart(t *testing.T, part string, dst any) {
	t.Helper()
	raw, err := base64.RawURLEncoding.DecodeString(part)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, dst); err != nil {
		t.Fatal(err)
	}
}
