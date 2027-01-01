package httpapi

import (
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"dashly/kit/auth"
	"dashly/kit/httpx"

	"dashly/auth/internal/accounts"
	"dashly/auth/internal/tokens"
)

// fakeAccounts records what the handlers pass in and returns canned results.
type fakeAccounts struct {
	session accounts.Session
	err     error

	gotRegister accounts.RegisterInput
	gotEmail    string
	gotToken    string
	gotFilter   accounts.UserFilter
	logoutCalls int
}

func (f *fakeAccounts) Register(_ context.Context, in accounts.RegisterInput) (accounts.Session, error) {
	f.gotRegister = in
	return f.session, f.err
}

func (f *fakeAccounts) Login(_ context.Context, email, _ string) (accounts.Session, error) {
	f.gotEmail = email
	return f.session, f.err
}

func (f *fakeAccounts) Refresh(_ context.Context, token string) (accounts.Session, error) {
	f.gotToken = token
	return f.session, f.err
}

func (f *fakeAccounts) Logout(_ context.Context, token string) error {
	f.gotToken = token
	f.logoutCalls++
	return f.err
}

func (f *fakeAccounts) Me(_ context.Context, userID string) (accounts.User, error) {
	return accounts.User{ID: userID, Email: "ana@example.com", Name: "Ana", Role: "customer"}, f.err
}

func (f *fakeAccounts) ListUsers(_ context.Context, filter accounts.UserFilter) (accounts.UserPage, error) {
	f.gotFilter = filter
	return accounts.UserPage{Items: []accounts.User{f.session.User}, Page: filter.Page, PageSize: filter.PageSize, Total: 41}, f.err
}

type staticKeys struct{ set auth.JWKS }

func (s staticKeys) JWKS(context.Context) (auth.JWKS, error) { return s.set, nil }

type testEnv struct {
	handler http.Handler
	fake    *fakeAccounts
	issuer  *tokens.Issuer
}

var ana = accounts.User{
	ID: "7c9e6679-7425-40de-944b-e07fc1f90ae7", Email: "ana@example.com", Name: "Ana", Role: "customer",
	CreatedAt: time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC),
}

func newEnv(t *testing.T, secure bool) *testEnv {
	t.Helper()
	key, err := tokens.GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	set := tokens.BuildJWKS([]ed25519.PublicKey{key.Public})
	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(set)
	}))
	t.Cleanup(jwks.Close)

	fake := &fakeAccounts{session: accounts.Session{
		User: ana, AccessToken: "access.jwt.token", AccessExpiresIn: 15 * time.Minute,
		RefreshToken: "new-refresh-token", RefreshExpiresAt: time.Now().Add(720 * time.Hour),
	}}
	log := slog.New(slog.DiscardHandler)
	rt := httpx.NewRouter("auth", log)
	NewHandler(fake, staticKeys{set}, auth.NewVerifier(jwks.URL), CookieConfig{Secure: secure}, log).Mount(rt)
	return &testEnv{handler: rt.Handler(), fake: fake, issuer: tokens.NewIssuer(key, 15*time.Minute)}
}

func (e *testEnv) do(t *testing.T, method, path, body string, mutate func(*http.Request)) *http.Response {
	t.Helper()
	var r io.Reader
	if body != "" {
		r = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, r)
	if mutate != nil {
		mutate(req)
	}
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	return rec.Result()
}

func (e *testEnv) bearer(t *testing.T, role string) func(*http.Request) {
	t.Helper()
	tok, err := e.issuer.Issue(tokens.Subject{UserID: ana.ID, Email: ana.Email, Name: ana.Name, Role: role})
	if err != nil {
		t.Fatal(err)
	}
	return func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+tok) }
}

func withCookie(value string) func(*http.Request) {
	return func(r *http.Request) { r.AddCookie(&http.Cookie{Name: RefreshCookieName, Value: value}) }
}

func refreshCookie(t *testing.T, resp *http.Response) *http.Cookie {
	t.Helper()
	for _, c := range resp.Cookies() {
		if c.Name == RefreshCookieName {
			return c
		}
	}
	t.Fatal("no refresh cookie in response")
	return nil
}

func errorCode(t *testing.T, resp *http.Response) httpx.ErrorDetail {
	t.Helper()
	var body httpx.ErrorBody
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("error body is not the shared shape: %v", err)
	}
	if body.Error.RequestID == "" {
		t.Error("errors must carry the request id")
	}
	return body.Error
}

const registerBody = `{"email":"ana@example.com","password":"long enough pw","name":"Ana","role":"customer"}`

func TestRegisterReturnsSessionAndSetsCookie(t *testing.T) {
	env := newEnv(t, true)
	resp := env.do(t, http.MethodPost, "/auth/register", registerBody, nil)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if env.fake.gotRegister.Email != "ana@example.com" || env.fake.gotRegister.Role != "customer" {
		t.Fatalf("input not passed on: %+v", env.fake.gotRegister)
	}
	if resp.Header.Get("Cache-Control") != "no-store" {
		t.Error("session responses must not be cached")
	}

	var body map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&body)
	if body["accessToken"] != "access.jwt.token" || body["expiresIn"] != float64(900) {
		t.Fatalf("unexpected session %v", body)
	}
	if _, leaked := body["refreshToken"]; leaked {
		t.Fatal("refresh token must only travel in the cookie")
	}
	user := body["user"].(map[string]any)
	if user["id"] != ana.ID || user["createdAt"] != "2026-12-01T10:00:00Z" {
		t.Fatalf("unexpected user %v", user)
	}

	c := refreshCookie(t, resp)
	if c.Value != "new-refresh-token" || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Path != "/api/auth" {
		t.Fatalf("cookie attributes wrong: %+v", c)
	}
	if c.MaxAge < 2591000 || c.MaxAge > 2592000 {
		t.Fatalf("cookie should last 30 days, Max-Age=%d", c.MaxAge)
	}
}

func TestCookieSecureCanBeTurnedOffForLocalHTTP(t *testing.T) {
	env := newEnv(t, false)
	resp := env.do(t, http.MethodPost, "/auth/login", `{"email":"ana@example.com","password":"x"}`, nil)
	if c := refreshCookie(t, resp); c.Secure || !c.HttpOnly {
		t.Fatalf("cookie attributes wrong: %+v", c)
	}
}

func TestRegisterRejectsMalformedBodies(t *testing.T) {
	env := newEnv(t, true)
	for _, body := range []string{"", "{", `{"email":"a@b.co","isAdmin":true}`, `{"email":5}`} {
		resp := env.do(t, http.MethodPost, "/auth/register", body, nil)
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("body %q: status %d, want 400", body, resp.StatusCode)
		}
		if code := errorCode(t, resp).Code; code != "bad_request" {
			t.Fatalf("code %q", code)
		}
	}
}

func TestErrorsMapToContractStatusCodes(t *testing.T) {
	cases := []struct {
		name   string
		err    error
		path   string
		body   string
		status int
		code   string
	}{
		{"validation", &accounts.ValidationError{Fields: map[string]string{"password": "must be at least 10 characters"}},
			"/auth/register", registerBody, 422, "validation_failed"},
		{"email taken", accounts.ErrEmailTaken, "/auth/register", registerBody, 409, "email_taken"},
		{"wrong password", accounts.ErrInvalidCredentials, "/auth/login", `{"email":"a@b.co","password":"x"}`, 401, "invalid_credentials"},
		{"locked", &accounts.TooManyAttemptsError{RetryAfter: 90 * time.Second}, "/auth/login", `{"email":"a@b.co","password":"x"}`, 429, "too_many_attempts"},
		{"unexpected", errors.New("db exploded: password=secret"), "/auth/login", `{"email":"a@b.co","password":"x"}`, 500, "internal_error"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			env := newEnv(t, true)
			env.fake.err = c.err
			resp := env.do(t, http.MethodPost, c.path, c.body, nil)
			if resp.StatusCode != c.status {
				t.Fatalf("status %d, want %d", resp.StatusCode, c.status)
			}
			detail := errorCode(t, resp)
			if detail.Code != c.code {
				t.Fatalf("code %q, want %q", detail.Code, c.code)
			}
			if strings.Contains(detail.Message, "secret") {
				t.Fatal("internal errors must not leak details")
			}
			if c.status == 422 && detail.Fields["password"] == "" {
				t.Fatal("validation errors must list the fields")
			}
			if c.status == 429 && resp.Header.Get("Retry-After") != "90" {
				t.Fatalf("Retry-After %q", resp.Header.Get("Retry-After"))
			}
		})
	}
}

func TestRefreshRotatesTheCookie(t *testing.T) {
	env := newEnv(t, true)
	resp := env.do(t, http.MethodPost, "/auth/refresh", "", withCookie("old-token"))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if env.fake.gotToken != "old-token" {
		t.Fatalf("cookie value not passed on: %q", env.fake.gotToken)
	}
	if c := refreshCookie(t, resp); c.Value != "new-refresh-token" {
		t.Fatalf("cookie not rotated: %+v", c)
	}
}

func TestRefreshFailuresClearTheCookie(t *testing.T) {
	env := newEnv(t, true)
	resp := env.do(t, http.MethodPost, "/auth/refresh", "", nil)
	if resp.StatusCode != http.StatusUnauthorized || errorCode(t, resp).Code != "invalid_refresh_token" {
		t.Fatalf("missing cookie: status %d", resp.StatusCode)
	}
	if env.fake.gotToken != "" {
		t.Fatal("service must not be called without a cookie")
	}

	env.fake.err = accounts.ErrInvalidRefresh // also what reuse of a rotated token returns
	resp = env.do(t, http.MethodPost, "/auth/refresh", "", withCookie("reused-token"))
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if c := refreshCookie(t, resp); c.Value != "" || c.MaxAge >= 0 || c.Path != "/api/auth" {
		t.Fatalf("cookie must be cleared on the same path: %+v", c)
	}
}

func TestLogoutRevokesAndClears(t *testing.T) {
	env := newEnv(t, true)
	resp := env.do(t, http.MethodPost, "/auth/logout", "", withCookie("current-token"))
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if env.fake.gotToken != "current-token" || env.fake.logoutCalls != 1 {
		t.Fatal("token was not revoked")
	}
	if c := refreshCookie(t, resp); c.Value != "" || c.MaxAge >= 0 {
		t.Fatalf("cookie not cleared: %+v", c)
	}

	resp = env.do(t, http.MethodPost, "/auth/logout", "", nil)
	if resp.StatusCode != http.StatusNoContent || env.fake.logoutCalls != 1 {
		t.Fatal("logout without a cookie should simply succeed")
	}
}

func TestMeNeedsAValidToken(t *testing.T) {
	env := newEnv(t, true)
	resp := env.do(t, http.MethodGet, "/auth/me", "", nil)
	if resp.StatusCode != http.StatusUnauthorized || errorCode(t, resp).Code != "unauthorized" {
		t.Fatalf("no token: status %d", resp.StatusCode)
	}
	resp = env.do(t, http.MethodGet, "/auth/me", "", func(r *http.Request) { r.Header.Set("Authorization", "Bearer forged.token.here") })
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("forged token: status %d", resp.StatusCode)
	}

	resp = env.do(t, http.MethodGet, "/auth/me", "", env.bearer(t, "courier"))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d", resp.StatusCode)
	}
	var body struct {
		User accounts.User `json:"user"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&body)
	if body.User.ID != ana.ID {
		t.Fatalf("me must use the token subject, got %+v", body.User)
	}
}

func TestMeForDeletedAccount(t *testing.T) {
	env := newEnv(t, true)
	env.fake.err = accounts.ErrUserNotFound
	resp := env.do(t, http.MethodGet, "/auth/me", "", env.bearer(t, "customer"))
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status %d", resp.StatusCode)
	}
}

func TestAdminUsersIsAdminOnly(t *testing.T) {
	env := newEnv(t, true)
	for _, role := range []string{"customer", "courier", "restaurant"} {
		resp := env.do(t, http.MethodGet, "/auth/admin/users", "", env.bearer(t, role))
		if resp.StatusCode != http.StatusForbidden || errorCode(t, resp).Code != "forbidden" {
			t.Fatalf("%s: status %d, want 403", role, resp.StatusCode)
		}
	}

	resp := env.do(t, http.MethodGet, "/auth/admin/users?role=courier&page=2&pageSize=10", "", env.bearer(t, "admin"))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if f := env.fake.gotFilter; f.Role != "courier" || f.Page != 2 || f.PageSize != 10 {
		t.Fatalf("filter not passed on: %+v", f)
	}
	var body map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&body)
	if body["page"] != float64(2) || body["pageSize"] != float64(10) || body["total"] != float64(41) || body["items"] == nil {
		t.Fatalf("not the paginated list shape: %v", body)
	}

	resp = env.do(t, http.MethodGet, "/auth/admin/users?page=0", "", env.bearer(t, "admin"))
	if resp.StatusCode != http.StatusUnprocessableEntity {
		t.Fatalf("bad page: status %d", resp.StatusCode)
	}

	// Every problem comes back in one response.
	resp = env.do(t, http.MethodGet, "/auth/admin/users?role=owner&pageSize=101", "", env.bearer(t, "admin"))
	if resp.StatusCode != http.StatusUnprocessableEntity {
		t.Fatalf("bad role and size: status %d", resp.StatusCode)
	}
	if fields := errorCode(t, resp).Fields; fields["role"] == "" || fields["pageSize"] == "" {
		t.Fatalf("want errors for role and pageSize, got %v", fields)
	}
}

func TestJWKSEndpoint(t *testing.T) {
	env := newEnv(t, true)
	resp := env.do(t, http.MethodGet, "/.well-known/jwks.json", "", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if cc := resp.Header.Get("Cache-Control"); cc != "public, max-age=300" {
		t.Fatalf("Cache-Control %q", cc)
	}
	var set auth.JWKS
	_ = json.NewDecoder(resp.Body).Decode(&set)
	if len(set.Keys) != 1 || set.Keys[0].Kid != env.issuer.KeyID() {
		t.Fatalf("unexpected key set %+v", set)
	}
}

func TestOpenAPIDocument(t *testing.T) {
	env := newEnv(t, true)
	resp := env.do(t, http.MethodGet, "/openapi.json", "", nil)
	var doc struct {
		OpenAPI string         `json:"openapi"`
		Paths   map[string]any `json:"paths"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&doc); err != nil {
		t.Fatalf("openapi.json is not valid JSON: %v", err)
	}
	if doc.OpenAPI != "3.1.0" {
		t.Fatalf("openapi %q", doc.OpenAPI)
	}
	for _, p := range []string{"/auth/register", "/auth/login", "/auth/refresh", "/auth/logout", "/auth/me", "/auth/admin/users", "/.well-known/jwks.json"} {
		if _, ok := doc.Paths[p]; !ok {
			t.Errorf("openapi.json does not describe %s", p)
		}
	}
}
