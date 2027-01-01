package accounts_test

import (
	"context"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"log/slog"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"dashly/contracts"
	"dashly/kit/auth"
	"dashly/kit/db"
	"dashly/kit/outbox"

	"dashly/auth/internal/accounts"
	"dashly/auth/internal/password"
	"dashly/auth/internal/signing"
	"dashly/auth/internal/tokens"
	"dashly/auth/migrations"
)

// Runs against a real Postgres when TEST_DATABASE_URL points at a superuser
// connection, for example:
//
//	TEST_DATABASE_URL=postgres://postgres:dashly-dev-root@localhost:5435/postgres?sslmode=disable go test ./...
//
// Each run creates a throwaway database and drops it afterwards.
func setup(t *testing.T) (*accounts.Service, *pgxpool.Pool, *contracts.Validator) {
	t.Helper()
	admin := os.Getenv("TEST_DATABASE_URL")
	if admin == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	log := slog.New(slog.DiscardHandler)

	name := "auth_test_" + strings.ReplaceAll(uuid.NewString()[:8], "-", "")
	adminConn, err := pgx.Connect(ctx, admin)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := adminConn.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = adminConn.Exec(context.Background(), "DROP DATABASE "+name+" WITH (FORCE)")
		_ = adminConn.Close(context.Background())
	})

	u, err := url.Parse(admin)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	dsn := u.String()

	if err := db.Migrate(ctx, dsn, migrations.FS, log, outbox.Schema); err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	key, err := signing.LoadActiveKey(ctx, pool, "", log)
	if err != nil {
		t.Fatal(err)
	}
	validator, err := contracts.NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	svc := accounts.NewService(accounts.Config{
		Pool:       pool,
		Hasher:     password.NewHasher(password.Params{Memory: 64, Time: 1, Threads: 1, SaltLen: 16, KeyLen: 32}),
		Issuer:     tokens.NewIssuer(key, 15*time.Minute),
		Events:     outbox.NewWriter("auth", validator),
		RefreshTTL: 720 * time.Hour,
		Log:        log,
	})
	return svc, pool, validator
}

func register(t *testing.T, svc *accounts.Service, email string) accounts.Session {
	t.Helper()
	s, err := svc.Register(context.Background(), accounts.RegisterInput{
		Email: email, Password: "correct horse battery", Name: "Arta Krasniqi", Role: auth.RoleCustomer,
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestRegisterWritesUserAndValidEventTogether(t *testing.T) {
	svc, pool, validator := setup(t)
	ctx := context.Background()
	sess := register(t, svc, "Arta@Example.com")

	if sess.User.Email != "arta@example.com" || sess.AccessToken == "" || sess.RefreshToken == "" {
		t.Fatalf("unexpected session %+v", sess)
	}

	var routingKey string
	var payload []byte
	err := pool.QueryRow(ctx, `SELECT routing_key, payload FROM outbox`).Scan(&routingKey, &payload)
	if err != nil {
		t.Fatalf("expected exactly one outbox row: %v", err)
	}
	if routingKey != "user.registered.v1" {
		t.Fatalf("routing key %q", routingKey)
	}
	env, err := validator.Validate(payload)
	if err != nil {
		t.Fatalf("outbox message breaks the contract: %v", err)
	}
	if env.Source != "auth" || env.CorrelationID != sess.User.ID {
		t.Fatalf("unexpected envelope %+v", env)
	}

	_, err = svc.Register(ctx, accounts.RegisterInput{
		Email: "ARTA@example.com ", Password: "another password", Name: "Copy", Role: auth.RoleCourier,
	})
	if !errors.Is(err, accounts.ErrEmailTaken) {
		t.Fatalf("same email in other case must be taken, got %v", err)
	}
	var rows int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM outbox`).Scan(&rows)
	if rows != 1 {
		t.Fatalf("a failed registration must not leave an event behind, got %d rows", rows)
	}
}

func TestRefreshRotationAndReuseDetection(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	register(t, svc, "arta@example.com")

	login, err := svc.Login(ctx, "ARTA@example.com", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	second, err := svc.Refresh(ctx, login.RefreshToken)
	if err != nil {
		t.Fatal(err)
	}
	if second.RefreshToken == login.RefreshToken || second.AccessToken == "" {
		t.Fatal("refresh must hand out a new token")
	}

	// The first token was rotated; showing it again looks like theft.
	if _, err := svc.Refresh(ctx, login.RefreshToken); !errors.Is(err, accounts.ErrInvalidRefresh) {
		t.Fatalf("reuse must fail, got %v", err)
	}
	// ...and it must have revoked the newest token of the family too.
	if _, err := svc.Refresh(ctx, second.RefreshToken); !errors.Is(err, accounts.ErrInvalidRefresh) {
		t.Fatalf("family must be revoked after reuse, got %v", err)
	}
}

func TestReuseDoesNotTouchOtherSessions(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	phone := register(t, svc, "arta@example.com")
	laptop, err := svc.Login(ctx, "arta@example.com", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Refresh(ctx, phone.RefreshToken); err != nil {
		t.Fatal(err)
	}
	_, _ = svc.Refresh(ctx, phone.RefreshToken) // reuse on the phone's family
	if _, err := svc.Refresh(ctx, laptop.RefreshToken); err != nil {
		t.Fatalf("another sign-in must keep working, got %v", err)
	}
}

func TestLogoutEndsTheSession(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	sess := register(t, svc, "arta@example.com")
	if err := svc.Logout(ctx, sess.RefreshToken); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Refresh(ctx, sess.RefreshToken); !errors.Is(err, accounts.ErrInvalidRefresh) {
		t.Fatalf("refresh after logout must fail, got %v", err)
	}
	if err := svc.Logout(ctx, "unknown-token"); err != nil {
		t.Fatalf("unknown tokens are ignored on logout, got %v", err)
	}
}

func TestLoginErrorsAndLockout(t *testing.T) {
	svc, _, _ := setup(t)
	ctx := context.Background()
	register(t, svc, "arta@example.com")

	if _, err := svc.Login(ctx, "nobody@example.com", "whatever pw"); !errors.Is(err, accounts.ErrInvalidCredentials) {
		t.Fatalf("unknown email: %v", err)
	}
	for i := range accounts.MaxFailedLogins {
		if _, err := svc.Login(ctx, "arta@example.com", "wrong password"); !errors.Is(err, accounts.ErrInvalidCredentials) {
			t.Fatalf("attempt %d: %v", i+1, err)
		}
	}
	_, err := svc.Login(ctx, "arta@example.com", "correct horse battery")
	var locked *accounts.TooManyAttemptsError
	if !errors.As(err, &locked) || locked.RetryAfter <= 0 || locked.RetryAfter > accounts.LockoutWindow {
		t.Fatalf("expected a lockout even with the right password, got %v", err)
	}
	// Other emails are not affected.
	register(t, svc, "drita@example.com")
	if _, err := svc.Login(ctx, "drita@example.com", "correct horse battery"); err != nil {
		t.Fatalf("lockout must be per email, got %v", err)
	}
}

func TestSeedIsIdempotent(t *testing.T) {
	svc, pool, _ := setup(t)
	ctx := context.Background()
	users := []accounts.DemoUser{
		{ID: "506e4079-2d57-537f-98af-b785df086c83", Email: "admin@dashly.test", Name: "Dashly Operations", Role: "admin"},
		{ID: "e7e761d6-462e-58b3-8c08-2671aebf292c", Email: "customer@dashly.test", Name: "Arta Krasniqi", Role: "customer"},
	}
	n, err := svc.SeedDemoUsers(ctx, users, "dashly-demo-password")
	if err != nil || n != 2 {
		t.Fatalf("first seed: n=%d err=%v", n, err)
	}
	n, err = svc.SeedDemoUsers(ctx, users, "dashly-demo-password")
	if err != nil || n != 0 {
		t.Fatalf("second seed must insert nothing: n=%d err=%v", n, err)
	}
	var events int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM outbox WHERE routing_key = 'user.registered.v1'`).Scan(&events)
	if events != 2 {
		t.Fatalf("expected one event per inserted user, got %d", events)
	}

	admin, err := svc.Login(ctx, "admin@dashly.test", "dashly-demo-password")
	if err != nil || admin.User.Role != "admin" || admin.User.ID != users[0].ID {
		t.Fatalf("seeded admin cannot sign in: %+v %v", admin.User, err)
	}

	page, err := svc.ListUsers(ctx, accounts.UserFilter{Role: "customer", Page: 1, PageSize: 1})
	if err != nil || page.Total != 1 || len(page.Items) != 1 || page.Items[0].Email != "customer@dashly.test" {
		t.Fatalf("role filter: %+v %v", page, err)
	}
	page, err = svc.ListUsers(ctx, accounts.UserFilter{Page: 2, PageSize: 1})
	if err != nil || page.Total != 2 || len(page.Items) != 1 {
		t.Fatalf("pagination: %+v %v", page, err)
	}
}

func TestSigningKeysSurviveRestartsAndRotation(t *testing.T) {
	_, pool, _ := setup(t)
	ctx := context.Background()
	log := slog.New(slog.DiscardHandler)

	dev1, err := signing.LoadActiveKey(ctx, pool, "", log)
	if err != nil {
		t.Fatal(err)
	}
	dev2, err := signing.LoadActiveKey(ctx, pool, "", log)
	if err != nil || dev1.ID != dev2.ID {
		t.Fatalf("a restart must reuse the stored development key: %v", err)
	}

	// Switching to a configured key keeps the old key in the JWKS so tokens it
	// signed in the last minutes still verify.
	fresh, _ := tokens.GenerateKey()
	der, _ := x509.MarshalPKCS8PrivateKey(fresh.Private)
	pemKey := string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}))
	prod, err := signing.LoadActiveKey(ctx, pool, pemKey, log)
	if err != nil || prod.ID != fresh.ID {
		t.Fatalf("configured key not used: %v", err)
	}
	set, err := signing.NewKeySet(pool, prod).JWKS(ctx)
	if err != nil {
		t.Fatal(err)
	}
	kids := map[string]bool{}
	for _, k := range set.Keys {
		kids[k.Kid] = true
	}
	if len(set.Keys) != 2 || !kids[dev1.ID] || !kids[prod.ID] {
		t.Fatalf("JWKS should list both keys, got %+v", set.Keys)
	}
	var stored []byte
	_ = pool.QueryRow(ctx, `SELECT private_key FROM signing_keys WHERE kid = $1`, prod.ID).Scan(&stored)
	if stored != nil {
		t.Fatal("a configured private key must never be written to the database")
	}
}
