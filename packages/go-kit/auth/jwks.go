// Package auth checks the access tokens issued by the auth service. Every service
// verifies tokens itself instead of trusting the gateway blindly.
package auth

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// Issuer and Audience must match what the auth service puts in every token.
const (
	Issuer   = "dashly-auth"
	Audience = "dashly"
)

// Roles a user can have, as carried in the token's role claim. Admins are only
// created by the demo seed or by hand, never through sign-up.
const (
	RoleCustomer   = "customer"
	RoleCourier    = "courier"
	RoleRestaurant = "restaurant"
	RoleAdmin      = "admin"
)

// Claims is what a verified access token tells us about the caller.
type Claims struct {
	jwt.RegisteredClaims
	Email string `json:"email"`
	Name  string `json:"name"`
	Role  string `json:"role"`
}

// UserID returns the token subject, which is the user id.
func (c *Claims) UserID() string { return c.Subject }

// JWK is one public key in a JSON Web Key Set.
type JWK struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Kid string `json:"kid"`
	Use string `json:"use,omitempty"`
	Alg string `json:"alg,omitempty"`
}

// JWKS is the document served at /.well-known/jwks.json.
type JWKS struct {
	Keys []JWK `json:"keys"`
}

// Verifier validates tokens with keys fetched from the auth service's JWKS URL.
// Keys are cached; an unknown key id triggers a refresh, which is how key
// rotation reaches every service without a restart.
type Verifier struct {
	url    string
	client *http.Client

	mu          sync.RWMutex
	keys        map[string]ed25519.PublicKey
	lastRefresh time.Time
}

// NewVerifier creates a verifier for the given JWKS URL.
func NewVerifier(jwksURL string) *Verifier {
	return &Verifier{url: jwksURL, client: &http.Client{Timeout: 3 * time.Second}, keys: map[string]ed25519.PublicKey{}}
}

// ErrInvalidToken is returned for any token that must not be trusted.
var ErrInvalidToken = errors.New("invalid token")

// Verify checks the signature, issuer, audience and expiry of a token.
func (v *Verifier) Verify(ctx context.Context, token string) (*Claims, error) {
	claims := &Claims{}
	_, err := jwt.ParseWithClaims(token, claims, func(t *jwt.Token) (any, error) {
		kid, _ := t.Header["kid"].(string)
		return v.key(ctx, kid)
	},
		jwt.WithValidMethods([]string{"EdDSA"}),
		jwt.WithIssuer(Issuer),
		jwt.WithAudience(Audience),
		jwt.WithExpirationRequired(),
		jwt.WithLeeway(5*time.Second),
	)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidToken, err)
	}
	if claims.Subject == "" || claims.Role == "" {
		return nil, fmt.Errorf("%w: missing subject or role", ErrInvalidToken)
	}
	return claims, nil
}

func (v *Verifier) key(ctx context.Context, kid string) (ed25519.PublicKey, error) {
	v.mu.RLock()
	k, ok := v.keys[kid]
	recent := time.Since(v.lastRefresh) < 30*time.Second
	v.mu.RUnlock()
	if ok {
		return k, nil
	}
	// Refresh at most every 30 seconds so forged kids cannot hammer the auth service.
	if recent {
		return nil, fmt.Errorf("unknown key id %q", kid)
	}
	if err := v.Refresh(ctx); err != nil {
		return nil, err
	}
	v.mu.RLock()
	defer v.mu.RUnlock()
	if k, ok := v.keys[kid]; ok {
		return k, nil
	}
	return nil, fmt.Errorf("unknown key id %q", kid)
}

// Refresh downloads the current key set.
func (v *Verifier) Refresh(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.url, nil)
	if err != nil {
		return err
	}
	resp, err := v.client.Do(req)
	if err != nil {
		return fmt.Errorf("fetch jwks: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("fetch jwks: status %d", resp.StatusCode)
	}
	var set JWKS
	if err := json.NewDecoder(resp.Body).Decode(&set); err != nil {
		return fmt.Errorf("decode jwks: %w", err)
	}
	keys := make(map[string]ed25519.PublicKey, len(set.Keys))
	for _, k := range set.Keys {
		if k.Kty != "OKP" || k.Crv != "Ed25519" {
			continue
		}
		raw, err := base64.RawURLEncoding.DecodeString(k.X)
		if err != nil || len(raw) != ed25519.PublicKeySize {
			continue
		}
		keys[k.Kid] = ed25519.PublicKey(raw)
	}
	v.mu.Lock()
	v.keys = keys
	v.lastRefresh = time.Now()
	v.mu.Unlock()
	return nil
}

type claimsKey struct{}

// FromContext returns the caller's claims set by Middleware.
func FromContext(ctx context.Context) (*Claims, bool) {
	c, ok := ctx.Value(claimsKey{}).(*Claims)
	return c, ok
}

// WithClaims stores claims in the context. Tests use it to fake a signed-in user.
func WithClaims(ctx context.Context, c *Claims) context.Context {
	return context.WithValue(ctx, claimsKey{}, c)
}

// Require only lets through requests with a valid token whose role is allowed.
// With no roles given, any signed-in user may pass.
func (v *Verifier) Require(onError func(w http.ResponseWriter, r *http.Request, status int, code, msg string), roles ...string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
			if !ok || token == "" {
				onError(w, r, http.StatusUnauthorized, "unauthorized", "Sign in to continue.")
				return
			}
			claims, err := v.Verify(r.Context(), token)
			if err != nil {
				onError(w, r, http.StatusUnauthorized, "unauthorized", "Your session has expired. Sign in again.")
				return
			}
			if len(roles) > 0 && !slices.Contains(roles, claims.Role) {
				onError(w, r, http.StatusForbidden, "forbidden", "You do not have access to this.")
				return
			}
			next.ServeHTTP(w, r.WithContext(WithClaims(r.Context(), claims)))
		})
	}
}
