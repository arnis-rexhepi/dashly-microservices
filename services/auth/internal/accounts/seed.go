package accounts

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"dashly/kit/outbox"

	"dashly/auth/internal/store"
)

// DemoUser is one account from the demo data file.
type DemoUser struct {
	ID    string
	Email string
	Name  string
	Role  string
}

// SeedDemoUsers creates the demo accounts that do not exist yet, all with the
// same password, and announces only the ones it actually created. Running it
// again, or on several replicas at once, changes nothing.
func (s *Service) SeedDemoUsers(ctx context.Context, users []DemoUser, demoPassword string) (int, error) {
	if n := len([]rune(demoPassword)); n < MinPasswordLen || n > MaxPasswordLen {
		return 0, fmt.Errorf("DEMO_USER_PASSWORD must be %d to %d characters", MinPasswordLen, MaxPasswordLen)
	}
	if err := ValidateDemoUsers(users); err != nil {
		return 0, err
	}
	// One hash for every demo account: argon2 is slow on purpose and the
	// password is the same anyway.
	hash := s.hasher.Hash(demoPassword)

	inserted := 0
	err := outbox.InTx(ctx, s.pool, func(tx pgx.Tx) error {
		q := s.q.WithTx(tx)
		for _, u := range users {
			row := store.NewUser{
				ID: u.ID, Email: NormalizeEmail(u.Email), Name: NormalizeName(u.Name), Role: u.Role, PasswordHash: hash,
			}
			created, err := q.InsertUserIfAbsent(ctx, row)
			if err != nil {
				return fmt.Errorf("seed user %s: %w", u.Email, err)
			}
			if !created {
				continue
			}
			user := User{ID: row.ID, Email: row.Email, Name: row.Name, Role: row.Role}
			if err := s.enqueueRegistered(ctx, tx, user); err != nil {
				return err
			}
			inserted++
		}
		return nil
	})
	return inserted, err
}

// ValidateDemoUsers checks every demo account before anything is written, so a
// typo in the data file fails the start instead of seeding half of it.
func ValidateDemoUsers(users []DemoUser) error {
	for _, u := range users {
		if err := checkDemoUser(u); err != nil {
			return err
		}
	}
	return nil
}

func checkDemoUser(u DemoUser) error {
	if uuid.Validate(u.ID) != nil {
		return fmt.Errorf("demo user %q has an invalid id", u.Email)
	}
	if msg := checkEmail(NormalizeEmail(u.Email)); msg != "" {
		return fmt.Errorf("demo user %q: email %s", u.Email, msg)
	}
	if msg := checkName(NormalizeName(u.Name)); msg != "" {
		return fmt.Errorf("demo user %q: name %s", u.Email, msg)
	}
	if !IsRole(u.Role) {
		return fmt.Errorf("demo user %q has unknown role %q", u.Email, u.Role)
	}
	return nil
}
