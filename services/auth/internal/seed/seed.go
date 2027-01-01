// Package seed reads the demo accounts from seed/demo-data.json.
package seed

import (
	"encoding/json"
	"fmt"
	"os"

	"dashly/auth/internal/accounts"
)

// file is the part of demo-data.json the auth service cares about. Other
// fields (restaurants, a courier's vehicle...) belong to other services and
// are ignored.
type file struct {
	Users []struct {
		ID    string `json:"id"`
		Email string `json:"email"`
		Name  string `json:"name"`
		Role  string `json:"role"`
	} `json:"users"`
}

// LoadUsers reads the demo users from the file at path.
func LoadUsers(path string) ([]accounts.DemoUser, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read demo data: %w", err)
	}
	return ParseUsers(raw)
}

// ParseUsers extracts the demo users from the contents of demo-data.json.
func ParseUsers(raw []byte) ([]accounts.DemoUser, error) {
	var f file
	if err := json.Unmarshal(raw, &f); err != nil {
		return nil, fmt.Errorf("parse demo data: %w", err)
	}
	users := make([]accounts.DemoUser, len(f.Users))
	for i, u := range f.Users {
		users[i] = accounts.DemoUser{ID: u.ID, Email: u.Email, Name: u.Name, Role: u.Role}
	}
	return users, nil
}
