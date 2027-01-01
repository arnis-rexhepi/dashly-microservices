package httpapi

import (
	"net/http"
	"time"
)

// Refresh cookie settings from the API contract. The path matches the
// gateway's public prefix, so the browser only sends the cookie to auth routes.
const (
	RefreshCookieName = "dashly_refresh"
	RefreshCookiePath = "/api/auth"
)

// CookieConfig controls the refresh cookie.
type CookieConfig struct {
	// Secure limits the cookie to HTTPS. Only local development over plain
	// HTTP turns it off.
	Secure bool
}

func (c CookieConfig) read(r *http.Request) string {
	cookie, err := r.Cookie(RefreshCookieName)
	if err != nil {
		return ""
	}
	return cookie.Value
}

func (c CookieConfig) set(w http.ResponseWriter, token string, expiresAt time.Time) {
	maxAge := int(time.Until(expiresAt).Seconds())
	http.SetCookie(w, c.base(token, maxAge, expiresAt))
}

func (c CookieConfig) clear(w http.ResponseWriter) {
	http.SetCookie(w, c.base("", -1, time.Unix(0, 0)))
}

// base builds the cookie. HttpOnly keeps it away from JavaScript (and so from
// XSS); SameSite=Lax stops other sites from sending it with their POSTs.
func (c CookieConfig) base(value string, maxAge int, expires time.Time) *http.Cookie {
	return &http.Cookie{
		Name:     RefreshCookieName,
		Value:    value,
		Path:     RefreshCookiePath,
		MaxAge:   maxAge,
		Expires:  expires.UTC(),
		HttpOnly: true,
		Secure:   c.Secure,
		SameSite: http.SameSiteLaxMode,
	}
}
