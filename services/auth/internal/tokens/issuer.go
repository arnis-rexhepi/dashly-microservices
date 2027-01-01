package tokens

import (
	"time"

	"github.com/golang-jwt/jwt/v5"

	"dashly/kit/auth"
)

// Subject is the user an access token is issued for.
type Subject struct {
	UserID string
	Email  string
	Name   string
	Role   string
}

// Issuer signs short-lived access tokens with the active key.
type Issuer struct {
	key SigningKey
	ttl time.Duration
	now func() time.Time
}

// NewIssuer creates an issuer that signs with key and tokens valid for ttl.
func NewIssuer(key SigningKey, ttl time.Duration) *Issuer {
	return &Issuer{key: key, ttl: ttl, now: time.Now}
}

// TTL is how long issued tokens stay valid.
func (i *Issuer) TTL() time.Duration { return i.ttl }

// KeyID is the id of the key that signs new tokens.
func (i *Issuer) KeyID() string { return i.key.ID }

// Issue returns a signed EdDSA JWT for the subject.
func (i *Issuer) Issue(s Subject) (string, error) {
	now := i.now()
	// A plain map keeps "aud" a single string, exactly as the contract shows it;
	// the typed claims of the JWT library would write it as an array.
	claims := jwt.MapClaims{
		"sub":   s.UserID,
		"email": s.Email,
		"name":  s.Name,
		"role":  s.Role,
		"iss":   auth.Issuer,
		"aud":   auth.Audience,
		"iat":   now.Unix(),
		"exp":   now.Add(i.ttl).Unix(),
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodEdDSA, claims)
	tok.Header["kid"] = i.key.ID
	return tok.SignedString(i.key.Private)
}
