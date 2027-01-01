package accounts

import (
	"errors"
	"strings"
	"testing"

	"dashly/kit/auth"
)

func validInput() RegisterInput {
	return RegisterInput{Email: "arta@example.com", Password: "long enough pw", Name: "Arta Krasniqi", Role: auth.RoleCustomer}
}

func TestValidateRegistrationNormalises(t *testing.T) {
	in := validInput()
	in.Email = "  Arta.Krasniqi+food@Example.COM "
	in.Name = "  Arta   Krasniqi "
	out, err := ValidateRegistration(in)
	if err != nil {
		t.Fatal(err)
	}
	if out.Email != "arta.krasniqi+food@example.com" {
		t.Errorf("email not normalised: %q", out.Email)
	}
	if out.Name != "Arta Krasniqi" {
		t.Errorf("name not normalised: %q", out.Name)
	}
	if out.Password != in.Password {
		t.Error("password must never be changed")
	}
}

func TestValidateRegistrationRejectsBadFields(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*RegisterInput)
		field  string
	}{
		{"missing email", func(i *RegisterInput) { i.Email = "" }, "email"},
		{"no at sign", func(i *RegisterInput) { i.Email = "ana.example.com" }, "email"},
		{"no tld", func(i *RegisterInput) { i.Email = "arta@localhost" }, "email"},
		{"double dot", func(i *RegisterInput) { i.Email = "ana..p@example.com" }, "email"},
		{"space inside", func(i *RegisterInput) { i.Email = "an a@example.com" }, "email"},
		{"display name", func(i *RegisterInput) { i.Email = "Arta <arta@example.com>" }, "email"},
		{"too long email", func(i *RegisterInput) { i.Email = strings.Repeat("a", 64) + "@" + strings.Repeat("b", 190) + ".com" }, "email"},
		{"short password", func(i *RegisterInput) { i.Password = "123456789" }, "password"},
		{"long password", func(i *RegisterInput) { i.Password = strings.Repeat("x", 129) }, "password"},
		{"blank password", func(i *RegisterInput) { i.Password = strings.Repeat(" ", 12) }, "password"},
		{"empty name", func(i *RegisterInput) { i.Name = "   " }, "name"},
		{"long name", func(i *RegisterInput) { i.Name = strings.Repeat("a", 81) }, "name"},
		{"control char in name", func(i *RegisterInput) { i.Name = "Arta\x00" }, "name"},
		{"admin role", func(i *RegisterInput) { i.Role = auth.RoleAdmin }, "role"},
		{"unknown role", func(i *RegisterInput) { i.Role = "owner" }, "role"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			in := validInput()
			c.mutate(&in)
			_, err := ValidateRegistration(in)
			var verr *ValidationError
			if !errors.As(err, &verr) {
				t.Fatalf("expected a validation error, got %v", err)
			}
			if _, ok := verr.Fields[c.field]; !ok || len(verr.Fields) != 1 {
				t.Fatalf("expected only %q to fail, got %v", c.field, verr.Fields)
			}
		})
	}
}

func TestValidateRegistrationAcceptsLimits(t *testing.T) {
	in := validInput()
	in.Password = strings.Repeat("é", 128) // counted in characters, not bytes
	in.Name = strings.Repeat("ë", 80)
	for _, role := range []string{auth.RoleCustomer, auth.RoleCourier, auth.RoleRestaurant} {
		in.Role = role
		if _, err := ValidateRegistration(in); err != nil {
			t.Fatalf("role %s: %v", role, err)
		}
	}
	in.Password = "0123456789"
	if _, err := ValidateRegistration(in); err != nil {
		t.Fatalf("10 characters must be enough: %v", err)
	}
}

func TestValidateLogin(t *testing.T) {
	if err := ValidateLogin("arta@example.com", "short"); err != nil {
		t.Fatalf("login must not apply the sign-up password rules: %v", err)
	}
	var verr *ValidationError
	if err := ValidateLogin(" ", ""); !errors.As(err, &verr) || len(verr.Fields) != 2 {
		t.Fatalf("expected both fields to fail, got %v", err)
	}
	if err := ValidateLogin("a@b.co", strings.Repeat("x", 129)); err == nil {
		t.Fatal("overlong password must be rejected before hashing")
	}
}

func TestCheckRoleFilter(t *testing.T) {
	for _, ok := range []string{"", auth.RoleAdmin, auth.RoleCourier} {
		if msg := CheckRoleFilter(ok); msg != "" {
			t.Errorf("%q: unexpected problem %q", ok, msg)
		}
	}
	if msg := CheckRoleFilter("owner"); msg != "must be one of customer, courier, restaurant, admin" {
		t.Errorf("unknown role: got %q", msg)
	}
}
