// Package accounts holds the auth service's business rules: registering,
// signing in, refreshing and ending sessions, and listing users.
package accounts

import (
	"errors"
	"slices"
	"time"

	"dashly/kit/auth"
)

// The roles people may pick when signing up, and every role. Admins are only
// created by the demo seed or by hand.
var (
	selfServiceRoles = []string{auth.RoleCustomer, auth.RoleCourier, auth.RoleRestaurant}
	allRoles         = []string{auth.RoleCustomer, auth.RoleCourier, auth.RoleRestaurant, auth.RoleAdmin}
)

// IsSelfServiceRole reports whether people may pick this role when signing up.
func IsSelfServiceRole(role string) bool { return slices.Contains(selfServiceRoles, role) }

// IsRole reports whether role is any known role, admin included.
func IsRole(role string) bool { return slices.Contains(allRoles, role) }

// User is an account as the API shows it. The password hash never leaves the store.
type User struct {
	ID        string    `json:"id"`
	Email     string    `json:"email"`
	Name      string    `json:"name"`
	Role      string    `json:"role"`
	CreatedAt time.Time `json:"createdAt"`
}

// Session is what a successful register, login or refresh returns. The refresh
// token goes into a cookie, never into the JSON body.
type Session struct {
	User             User
	AccessToken      string
	AccessExpiresIn  time.Duration
	RefreshToken     string
	RefreshExpiresAt time.Time
}

// UserFilter selects a page of users for the admin list.
type UserFilter struct {
	Role     string
	Page     int
	PageSize int
}

// UserPage is one page of the admin user list.
type UserPage struct {
	Items    []User
	Page     int
	PageSize int
	Total    int
}

// Errors the HTTP layer turns into specific status codes.
var (
	ErrEmailTaken         = errors.New("email already registered")
	ErrInvalidCredentials = errors.New("invalid email or password")
	ErrInvalidRefresh     = errors.New("refresh token is invalid or expired")
	ErrUserNotFound       = errors.New("user not found")
)

// TooManyAttemptsError means sign-in for this email is locked for a while.
type TooManyAttemptsError struct {
	RetryAfter time.Duration
}

func (e *TooManyAttemptsError) Error() string { return "too many failed sign-in attempts" }
