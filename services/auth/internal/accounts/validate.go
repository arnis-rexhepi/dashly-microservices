package accounts

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Limits for account fields. Passwords are capped so nobody can make us hash
// megabytes of input; the maximum is far above any real passphrase.
const (
	MinPasswordLen = 10
	MaxPasswordLen = 128
	MaxNameLen     = 80
	maxEmailLen    = 254
)

// RegisterInput is what a new user sends to create an account.
type RegisterInput struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	Name     string `json:"name"`
	Role     string `json:"role"`
}

// ValidationError lists every invalid field with a short reason.
type ValidationError struct {
	Fields map[string]string
}

func (e *ValidationError) Error() string { return "validation failed" }

// NormalizeEmail trims and lower-cases an email so "Arta@Example.com " and
// "arta@example.com" are the same account.
func NormalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// NormalizeName trims surrounding spaces and collapses inner runs of spaces.
func NormalizeName(name string) string {
	return strings.Join(strings.Fields(name), " ")
}

// ValidateRegistration normalises the input and checks every field. It returns
// the cleaned input, or a ValidationError naming each problem.
func ValidateRegistration(in RegisterInput) (RegisterInput, error) {
	out := RegisterInput{
		Email:    NormalizeEmail(in.Email),
		Password: in.Password,
		Name:     NormalizeName(in.Name),
		Role:     in.Role,
	}
	fields := map[string]string{}
	if msg := checkEmail(out.Email); msg != "" {
		fields["email"] = msg
	}
	if msg := checkPassword(out.Password); msg != "" {
		fields["password"] = msg
	}
	if msg := checkName(out.Name); msg != "" {
		fields["name"] = msg
	}
	if !IsSelfServiceRole(out.Role) {
		fields["role"] = "must be one of " + strings.Join(selfServiceRoles, ", ")
	}
	if len(fields) > 0 {
		return out, &ValidationError{Fields: fields}
	}
	return out, nil
}

// ValidateLogin checks that both fields are present and of a sane size. It does
// not apply the password rules, so accounts made under older rules can still sign in.
func ValidateLogin(email, password string) error {
	fields := map[string]string{}
	if e := NormalizeEmail(email); e == "" {
		fields["email"] = "is required"
	} else if len(e) > maxEmailLen {
		fields["email"] = "is too long"
	}
	if password == "" {
		fields["password"] = "is required"
	} else if utf8.RuneCountInString(password) > MaxPasswordLen {
		fields["password"] = "is too long"
	}
	if len(fields) > 0 {
		return &ValidationError{Fields: fields}
	}
	return nil
}

func checkPassword(p string) string {
	n := utf8.RuneCountInString(p)
	switch {
	case n < MinPasswordLen:
		return fmt.Sprintf("must be at least %d characters", MinPasswordLen)
	case n > MaxPasswordLen:
		return fmt.Sprintf("must be at most %d characters", MaxPasswordLen)
	case strings.TrimSpace(p) == "":
		return "must not be only spaces"
	}
	return ""
}

func checkName(name string) string {
	n := utf8.RuneCountInString(name)
	switch {
	case n == 0:
		return "is required"
	case n > MaxNameLen:
		return fmt.Sprintf("must be at most %d characters", MaxNameLen)
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return "must not contain control characters"
		}
	}
	return ""
}

// checkEmail accepts the common address form local@domain.tld. It is stricter
// than RFC 5322 on purpose: quoted local parts and IP-literal domains are legal
// but in practice only show up in abuse.
func checkEmail(email string) string {
	if email == "" {
		return "is required"
	}
	if len(email) > maxEmailLen {
		return "is too long"
	}
	local, domain, ok := strings.Cut(email, "@")
	if !ok || !validLocalPart(local) || !validDomain(domain) {
		return "must be a valid email address"
	}
	return ""
}

func validLocalPart(s string) bool {
	if s == "" || len(s) > 64 || s[0] == '.' || s[len(s)-1] == '.' || strings.Contains(s, "..") {
		return false
	}
	for _, r := range s {
		if !(isASCIIAlnum(r) || strings.ContainsRune(".!#$%&'*+/=?^_`{|}~-", r)) {
			return false
		}
	}
	return true
}

func validDomain(s string) bool {
	labels := strings.Split(s, ".")
	if len(labels) < 2 || len(s) > 253 {
		return false
	}
	for _, l := range labels {
		if l == "" || len(l) > 63 || l[0] == '-' || l[len(l)-1] == '-' {
			return false
		}
		for _, r := range l {
			if !isASCIIAlnum(r) && r != '-' {
				return false
			}
		}
	}
	tld := labels[len(labels)-1]
	if len(tld) < 2 {
		return false
	}
	for _, r := range tld {
		if !unicode.IsLetter(r) {
			return false
		}
	}
	return true
}

func isASCIIAlnum(r rune) bool {
	return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')
}

// Paging limits for the admin user list.
const (
	DefaultPageSize = 20
	MaxPageSize     = 100
)

// CheckRoleFilter checks the admin list's role filter. Empty means every role.
// It returns the problem, or "" when the value is fine.
func CheckRoleFilter(role string) string {
	if role != "" && !IsRole(role) {
		return "must be one of " + strings.Join(allRoles, ", ")
	}
	return ""
}
