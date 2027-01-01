package accounts

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"dashly/contracts"
	"dashly/kit/outbox"

	"dashly/auth/internal/password"
	"dashly/auth/internal/refresh"
	"dashly/auth/internal/store"
	"dashly/auth/internal/tokens"
)

// Service implements registration, sign-in and sessions on top of Postgres.
type Service struct {
	pool       *pgxpool.Pool
	q          *store.Queries
	hasher     *password.Hasher
	issuer     *tokens.Issuer
	events     *outbox.Writer
	refreshTTL time.Duration
	log        *slog.Logger
	now        func() time.Time
}

// Config wires a Service.
type Config struct {
	Pool       *pgxpool.Pool
	Hasher     *password.Hasher
	Issuer     *tokens.Issuer
	Events     *outbox.Writer
	RefreshTTL time.Duration
	Log        *slog.Logger
}

// NewService creates the service.
func NewService(c Config) *Service {
	return &Service{
		pool: c.Pool, q: store.New(c.Pool), hasher: c.Hasher, issuer: c.Issuer,
		events: c.Events, refreshTTL: c.RefreshTTL, log: c.Log, now: time.Now,
	}
}

// Register creates an account, announces it with user.registered and signs the
// user in. The user row, the event and the first refresh token commit together.
func (s *Service) Register(ctx context.Context, in RegisterInput) (Session, error) {
	in, err := ValidateRegistration(in)
	if err != nil {
		return Session{}, err
	}
	// Hash before checking the email so a taken email answers as slowly as a
	// new one and response times do not reveal which emails are registered.
	hash := s.hasher.Hash(in.Password)
	id, err := uuid.NewV7()
	if err != nil {
		return Session{}, err
	}

	var sess Session
	err = outbox.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		row, err := q.InsertUser(ctx, store.NewUser{
			ID: id.String(), Email: in.Email, Name: in.Name, Role: in.Role, PasswordHash: hash,
		})
		if errors.Is(err, store.ErrDuplicate) {
			return ErrEmailTaken
		}
		if err != nil {
			return fmt.Errorf("insert user: %w", err)
		}
		user := toUser(row)
		if err := s.enqueueRegistered(ctx, tx, user); err != nil {
			return err
		}
		sess, _, err = s.startSession(ctx, q, user, "")
		return err
	})
	if err != nil {
		return Session{}, err
	}
	registrationsTotal.WithLabelValues(sess.User.Role).Inc()
	s.log.InfoContext(ctx, "user registered", "user_id", sess.User.ID, "role", sess.User.Role)
	return sess, nil
}

// Login checks the credentials and starts a new session. Unknown emails and
// wrong passwords give the same error after the same amount of work.
func (s *Service) Login(ctx context.Context, email, pw string) (Session, error) {
	if err := ValidateLogin(email, pw); err != nil {
		return Session{}, err
	}
	email = NormalizeEmail(email)
	now := s.now()

	failures, err := s.q.RecentLoginFailures(ctx, email, now.Add(-LockoutWindow), MaxFailedLogins)
	if err != nil {
		return Session{}, fmt.Errorf("load login failures: %w", err)
	}
	if wait := LockoutRemaining(failures, now); wait > 0 {
		loginsTotal.WithLabelValues(loginLocked).Inc()
		return Session{}, &TooManyAttemptsError{RetryAfter: wait}
	}

	row, err := s.q.UserByEmail(ctx, email)
	switch {
	case errors.Is(err, store.ErrNotFound):
		s.hasher.VerifyDummy(pw)
		return Session{}, s.failLogin(ctx, email, now)
	case err != nil:
		return Session{}, fmt.Errorf("load user: %w", err)
	}
	ok, err := s.hasher.Verify(row.PasswordHash, pw)
	if err != nil {
		return Session{}, fmt.Errorf("verify password of user %s: %w", row.ID, err)
	}
	if !ok {
		return Session{}, s.failLogin(ctx, email, now)
	}

	if err := s.q.ClearLoginFailures(ctx, email); err != nil {
		s.log.WarnContext(ctx, "could not clear login failures", "error", err)
	}
	if s.hasher.NeedsRehash(row.PasswordHash) {
		if err := s.q.UpdatePasswordHash(ctx, row.ID, s.hasher.Hash(pw)); err != nil {
			s.log.WarnContext(ctx, "could not upgrade password hash", "user_id", row.ID, "error", err)
		}
	}

	sess, _, err := s.startSession(ctx, s.q, toUser(row), "")
	if err != nil {
		return Session{}, err
	}
	loginsTotal.WithLabelValues(loginSuccess).Inc()
	return sess, nil
}

func (s *Service) failLogin(ctx context.Context, email string, at time.Time) error {
	loginsTotal.WithLabelValues(loginInvalidCredentials).Inc()
	if err := s.q.RecordLoginFailure(ctx, email, at); err != nil {
		return fmt.Errorf("record login failure: %w", err)
	}
	return ErrInvalidCredentials
}

// Refresh swaps a refresh token for a new one and a new access token. Presenting
// a token that was already swapped revokes its whole family.
func (s *Service) Refresh(ctx context.Context, token string) (Session, error) {
	if !refresh.LooksValid(token) {
		return Session{}, ErrInvalidRefresh
	}
	var sess Session
	var reused *store.RefreshToken
	err := outbox.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		old, err := q.LockRefreshToken(ctx, refresh.Hash(token))
		if errors.Is(err, store.ErrNotFound) {
			return ErrInvalidRefresh
		}
		if err != nil {
			return fmt.Errorf("load refresh token: %w", err)
		}

		switch refresh.Decide(refresh.Stored{ExpiresAt: old.ExpiresAt, RevokedAt: old.RevokedAt, ReplacedBy: old.ReplacedBy}, s.now()) {
		case refresh.RevokeFamily:
			// Return nil so the revocation commits; the caller still gets an error.
			reused = &old
			return q.RevokeFamily(ctx, old.FamilyID)
		case refresh.Reject:
			return ErrInvalidRefresh
		}

		row, err := q.UserByID(ctx, old.UserID)
		if errors.Is(err, store.ErrNotFound) {
			return ErrInvalidRefresh
		}
		if err != nil {
			return fmt.Errorf("load user: %w", err)
		}
		var newID string
		sess, newID, err = s.startSession(ctx, q, toUser(row), old.FamilyID)
		if err != nil {
			return err
		}
		return q.MarkRefreshTokenRotated(ctx, old.ID, newID)
	})
	if err != nil {
		return Session{}, err
	}
	if reused != nil {
		refreshReuseTotal.Inc()
		s.log.WarnContext(ctx, "refresh token reuse detected, token family revoked",
			"user_id", reused.UserID, "family_id", reused.FamilyID)
		return Session{}, ErrInvalidRefresh
	}
	return sess, nil
}

// Logout ends the session the refresh token belongs to. Unknown or malformed
// tokens are ignored, because the result for the caller is the same.
func (s *Service) Logout(ctx context.Context, token string) error {
	if !refresh.LooksValid(token) {
		return nil
	}
	return outbox.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		t, err := q.LockRefreshToken(ctx, refresh.Hash(token))
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		return q.RevokeFamily(ctx, t.FamilyID)
	})
}

// Me returns the current state of a user's account.
func (s *Service) Me(ctx context.Context, userID string) (User, error) {
	if uuid.Validate(userID) != nil {
		return User{}, ErrUserNotFound
	}
	row, err := s.q.UserByID(ctx, userID)
	if errors.Is(err, store.ErrNotFound) {
		return User{}, ErrUserNotFound
	}
	if err != nil {
		return User{}, err
	}
	return toUser(row), nil
}

// ListUsers returns one page of users for the admin screen.
func (s *Service) ListUsers(ctx context.Context, f UserFilter) (UserPage, error) {
	rows, total, err := s.q.ListUsers(ctx, f.Role, f.PageSize, (f.Page-1)*f.PageSize)
	if err != nil {
		return UserPage{}, err
	}
	items := make([]User, len(rows))
	for i, r := range rows {
		items[i] = toUser(r)
	}
	return UserPage{Items: items, Page: f.Page, PageSize: f.PageSize, Total: total}, nil
}

// Cleanup deletes login failures and refresh tokens that no longer matter.
func (s *Service) Cleanup(ctx context.Context) error {
	return s.q.DeleteStale(ctx, LockoutWindow, 7*24*time.Hour)
}

// startSession stores a new refresh token (in familyID, or a new family when
// empty) and signs an access token. It returns the new refresh token's row id.
func (s *Service) startSession(ctx context.Context, q *store.Queries, u User, familyID string) (Session, string, error) {
	tokenID, err := uuid.NewV7()
	if err != nil {
		return Session{}, "", err
	}
	if familyID == "" {
		familyID = tokenID.String()
	}
	token, hash := refresh.New()
	expiresAt := s.now().Add(s.refreshTTL)
	if err := q.InsertRefreshToken(ctx, store.NewRefreshToken{
		ID: tokenID.String(), UserID: u.ID, FamilyID: familyID, Hash: hash, ExpiresAt: expiresAt,
	}); err != nil {
		return Session{}, "", fmt.Errorf("store refresh token: %w", err)
	}
	access, err := s.issuer.Issue(tokens.Subject{UserID: u.ID, Email: u.Email, Name: u.Name, Role: u.Role})
	if err != nil {
		return Session{}, "", fmt.Errorf("sign access token: %w", err)
	}
	return Session{
		User: u, AccessToken: access, AccessExpiresIn: s.issuer.TTL(),
		RefreshToken: token, RefreshExpiresAt: expiresAt,
	}, tokenID.String(), nil
}

// registeredEvent builds the user.registered event for a new account.
func registeredEvent(u User) outbox.Event {
	return outbox.Event{
		Type:          contracts.UserRegistered,
		CorrelationID: u.ID,
		Data:          contracts.UserRegisteredV1{UserID: u.ID, Email: u.Email, Name: u.Name, Role: u.Role},
	}
}

func (s *Service) enqueueRegistered(ctx context.Context, tx pgx.Tx, u User) error {
	if err := s.events.Enqueue(ctx, tx, registeredEvent(u)); err != nil {
		return fmt.Errorf("enqueue user.registered: %w", err)
	}
	return nil
}

func toUser(r store.User) User {
	return User{ID: r.ID, Email: r.Email, Name: r.Name, Role: r.Role, CreatedAt: r.CreatedAt.UTC()}
}
