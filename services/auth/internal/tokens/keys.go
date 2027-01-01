// Package tokens signs access tokens and publishes the matching public keys.
package tokens

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"fmt"
	"strings"

	"dashly/kit/auth"
)

// SigningKey is an Ed25519 key pair with its key id.
type SigningKey struct {
	ID      string
	Private ed25519.PrivateKey
	Public  ed25519.PublicKey
}

// GenerateKey creates a new random signing key.
func GenerateKey() (SigningKey, error) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return SigningKey{}, err
	}
	return SigningKey{ID: KeyID(pub), Private: priv, Public: pub}, nil
}

// ParsePrivateKeyPEM reads a PKCS#8 PEM Ed25519 private key, as printed by
// `openssl genpkey -algorithm ed25519`. Escaped "\n" sequences are accepted
// too, because multi-line values are awkward in .env files.
func ParsePrivateKeyPEM(s string) (SigningKey, error) {
	s = strings.ReplaceAll(strings.TrimSpace(s), `\n`, "\n")
	block, _ := pem.Decode([]byte(s))
	if block == nil {
		return SigningKey{}, errors.New("JWT_PRIVATE_KEY_PEM is not PEM encoded")
	}
	return ParsePrivateKeyDER(block.Bytes)
}

// ParsePrivateKeyDER reads a PKCS#8 DER Ed25519 private key.
func ParsePrivateKeyDER(der []byte) (SigningKey, error) {
	key, err := x509.ParsePKCS8PrivateKey(der)
	if err != nil {
		return SigningKey{}, fmt.Errorf("parse PKCS#8 private key: %w", err)
	}
	priv, ok := key.(ed25519.PrivateKey)
	if !ok {
		return SigningKey{}, fmt.Errorf("private key is %T, want Ed25519", key)
	}
	pub := priv.Public().(ed25519.PublicKey)
	return SigningKey{ID: KeyID(pub), Private: priv, Public: pub}, nil
}

// MarshalPrivateKeyDER encodes the private key as PKCS#8 DER for storage.
func (k SigningKey) MarshalPrivateKeyDER() ([]byte, error) {
	return x509.MarshalPKCS8PrivateKey(k.Private)
}

// KeyID derives a stable key id from the public key: the RFC 7638 JWK
// thumbprint. The same key always gets the same id, on every replica, without
// anyone having to choose or store a name.
func KeyID(pub ed25519.PublicKey) string {
	// RFC 7638: hash the required members in lexicographic order, no spaces.
	canonical := `{"crv":"Ed25519","kty":"OKP","x":"` + base64.RawURLEncoding.EncodeToString(pub) + `"}`
	sum := sha256.Sum256([]byte(canonical))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// PublicJWK describes a public key the way JWKS consumers expect it.
func PublicJWK(pub ed25519.PublicKey) auth.JWK {
	return auth.JWK{
		Kty: "OKP",
		Crv: "Ed25519",
		X:   base64.RawURLEncoding.EncodeToString(pub),
		Kid: KeyID(pub),
		Use: "sig",
		Alg: "EdDSA",
	}
}

// BuildJWKS turns public keys into a key set, skipping duplicates.
func BuildJWKS(keys []ed25519.PublicKey) auth.JWKS {
	set := auth.JWKS{Keys: make([]auth.JWK, 0, len(keys))}
	seen := map[string]bool{}
	for _, k := range keys {
		jwk := PublicJWK(k)
		if !seen[jwk.Kid] {
			seen[jwk.Kid] = true
			set.Keys = append(set.Keys, jwk)
		}
	}
	return set
}
