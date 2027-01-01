// Package httpapi exposes the auth service over HTTP.
package httpapi

import (
	"context"
	_ "embed"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"time"

	"dashly/kit/auth"
	"dashly/kit/httpx"

	"dashly/auth/internal/accounts"
)

// Accounts is the business logic the handlers call.
type Accounts interface {
	Register(ctx context.Context, in accounts.RegisterInput) (accounts.Session, error)
	Login(ctx context.Context, email, password string) (accounts.Session, error)
	Refresh(ctx context.Context, token string) (accounts.Session, error)
	Logout(ctx context.Context, token string) error
	Me(ctx context.Context, userID string) (accounts.User, error)
	ListUsers(ctx context.Context, f accounts.UserFilter) (accounts.UserPage, error)
}

// KeySet provides the public keys served as the JWKS.
type KeySet interface {
	JWKS(ctx context.Context) (auth.JWKS, error)
}

// Handler serves the auth endpoints.
type Handler struct {
	accounts Accounts
	keys     KeySet
	verifier *auth.Verifier
	cookies  CookieConfig
	log      *slog.Logger
}

// NewHandler creates the HTTP handlers.
func NewHandler(a Accounts, keys KeySet, verifier *auth.Verifier, cookies CookieConfig, log *slog.Logger) *Handler {
	return &Handler{accounts: a, keys: keys, verifier: verifier, cookies: cookies, log: log}
}

//go:embed openapi.json
var openAPIDoc []byte

// Mount registers every public route on the router.
func (h *Handler) Mount(rt *httpx.Router) {
	signedIn := h.verifier.Require(httpx.Error)
	adminOnly := h.verifier.Require(httpx.Error, auth.RoleAdmin)

	rt.HandleFunc("POST /auth/register", h.register)
	rt.HandleFunc("POST /auth/login", h.login)
	rt.HandleFunc("POST /auth/refresh", h.refresh)
	rt.HandleFunc("POST /auth/logout", h.logout)
	rt.Handle("GET /auth/me", signedIn(http.HandlerFunc(h.me)))
	rt.Handle("GET /auth/admin/users", adminOnly(http.HandlerFunc(h.listUsers)))
	rt.HandleFunc("GET /.well-known/jwks.json", h.jwks)
	rt.HandleFunc("GET /openapi.json", httpx.OpenAPI(openAPIDoc))
}

// sessionResponse is the Session object of the API contract.
type sessionResponse struct {
	User        accounts.User `json:"user"`
	AccessToken string        `json:"accessToken"`
	ExpiresIn   int           `json:"expiresIn"`
}

type userResponse struct {
	User accounts.User `json:"user"`
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// register creates an account: POST /auth/register.
func (h *Handler) register(w http.ResponseWriter, r *http.Request) {
	var in accounts.RegisterInput
	if !httpx.ReadJSON(w, r, &in) {
		return
	}
	sess, err := h.accounts.Register(r.Context(), in)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	h.writeSession(w, http.StatusCreated, sess)
}

// login signs a user in: POST /auth/login.
func (h *Handler) login(w http.ResponseWriter, r *http.Request) {
	var in loginRequest
	if !httpx.ReadJSON(w, r, &in) {
		return
	}
	sess, err := h.accounts.Login(r.Context(), in.Email, in.Password)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	h.writeSession(w, http.StatusOK, sess)
}

// refresh rotates the refresh cookie and returns a new access token: POST /auth/refresh.
func (h *Handler) refresh(w http.ResponseWriter, r *http.Request) {
	token := h.cookies.read(r)
	if token == "" {
		h.fail(w, r, accounts.ErrInvalidRefresh)
		return
	}
	sess, err := h.accounts.Refresh(r.Context(), token)
	if err != nil {
		h.fail(w, r, err)
		return
	}
	h.writeSession(w, http.StatusOK, sess)
}

// logout ends the session and clears the cookie: POST /auth/logout.
func (h *Handler) logout(w http.ResponseWriter, r *http.Request) {
	if token := h.cookies.read(r); token != "" {
		if err := h.accounts.Logout(r.Context(), token); err != nil {
			httpx.InternalError(w, r, h.log, err)
			return
		}
	}
	h.cookies.clear(w)
	w.WriteHeader(http.StatusNoContent)
}

// me returns the signed-in user: GET /auth/me.
func (h *Handler) me(w http.ResponseWriter, r *http.Request) {
	claims, _ := auth.FromContext(r.Context())
	user, err := h.accounts.Me(r.Context(), claims.UserID())
	if err != nil {
		h.fail(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.JSON(w, http.StatusOK, userResponse{User: user})
}

// listUsers returns a page of users for admins: GET /auth/admin/users.
func (h *Handler) listUsers(w http.ResponseWriter, r *http.Request) {
	req, fields := httpx.ParsePage(r, accounts.DefaultPageSize, accounts.MaxPageSize)
	role := r.URL.Query().Get("role")
	if msg := accounts.CheckRoleFilter(role); msg != "" {
		fields["role"] = msg
	}
	if len(fields) > 0 {
		httpx.ValidationError(w, r, fields)
		return
	}
	page, err := h.accounts.ListUsers(r.Context(), accounts.UserFilter{Role: role, Page: req.Page, PageSize: req.PageSize})
	if err != nil {
		h.fail(w, r, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.JSON(w, http.StatusOK, httpx.NewPage(page.Items, req, page.Total))
}

// jwksMaxAge is short so a newly added key spreads quickly; verifiers also
// re-fetch on their own when they meet an unknown key id.
const jwksMaxAge = 5 * time.Minute

// jwks publishes the public signing keys: GET /.well-known/jwks.json.
func (h *Handler) jwks(w http.ResponseWriter, r *http.Request) {
	set, err := h.keys.JWKS(r.Context())
	if err != nil {
		httpx.InternalError(w, r, h.log, err)
		return
	}
	w.Header().Set("Cache-Control", "public, max-age="+strconv.Itoa(int(jwksMaxAge.Seconds())))
	httpx.JSON(w, http.StatusOK, set)
}

func (h *Handler) writeSession(w http.ResponseWriter, status int, s accounts.Session) {
	h.cookies.set(w, s.RefreshToken, s.RefreshExpiresAt)
	// Tokens must never be stored by a browser or proxy cache.
	w.Header().Set("Cache-Control", "no-store")
	httpx.JSON(w, status, sessionResponse{
		User: s.User, AccessToken: s.AccessToken, ExpiresIn: int(s.AccessExpiresIn.Seconds()),
	})
}

// fail maps business errors to the shared error shape and status codes.
func (h *Handler) fail(w http.ResponseWriter, r *http.Request, err error) {
	var invalid *accounts.ValidationError
	var locked *accounts.TooManyAttemptsError
	switch {
	case errors.As(err, &invalid):
		httpx.ValidationError(w, r, invalid.Fields)
	case errors.Is(err, accounts.ErrEmailTaken):
		httpx.Error(w, r, http.StatusConflict, "email_taken", "An account with this email already exists.")
	case errors.Is(err, accounts.ErrInvalidCredentials):
		httpx.Error(w, r, http.StatusUnauthorized, "invalid_credentials", "The email or password is incorrect.")
	case errors.As(err, &locked):
		w.Header().Set("Retry-After", strconv.Itoa(int(math.Ceil(locked.RetryAfter.Seconds()))))
		httpx.Error(w, r, http.StatusTooManyRequests, "too_many_attempts",
			"Too many failed sign-in attempts. Try again in a few minutes.")
	case errors.Is(err, accounts.ErrInvalidRefresh):
		h.cookies.clear(w)
		httpx.Error(w, r, http.StatusUnauthorized, "invalid_refresh_token", "Your session has ended. Sign in again.")
	case errors.Is(err, accounts.ErrUserNotFound):
		// The token is valid but the account is gone, so the session is over.
		httpx.Error(w, r, http.StatusUnauthorized, "unauthorized", "Your account no longer exists.")
	default:
		httpx.InternalError(w, r, h.log, err)
	}
}
