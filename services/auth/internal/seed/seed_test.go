package seed

import (
	"testing"

	"dashly/auth/internal/accounts"
)

func TestParseUsersIgnoresOtherFields(t *testing.T) {
	raw := []byte(`{"city":{"name":"Prishtina"},"users":[
		{"id":"e7e761d6-462e-58b3-8c08-2671aebf292c","email":"customer@dashly.test","name":"Arta","role":"customer"},
		{"id":"11111111-1111-4111-8111-111111111111","email":"bot@dashly.test","name":"Bot","role":"courier","vehicle":"scooter"}
	],"restaurants":[{"name":"x"}]}`)
	users, err := ParseUsers(raw)
	if err != nil {
		t.Fatal(err)
	}
	want := accounts.DemoUser{ID: "11111111-1111-4111-8111-111111111111", Email: "bot@dashly.test", Name: "Bot", Role: "courier"}
	if len(users) != 2 || users[1] != want {
		t.Fatalf("unexpected users %+v", users)
	}
}

func TestLoadUsersReadsTheRepoSeedFile(t *testing.T) {
	users, err := LoadUsers("../../../../seed/demo-data.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := accounts.ValidateDemoUsers(users); err != nil {
		t.Fatalf("seed file has an invalid account: %v", err)
	}
	roles := map[string]int{}
	for _, u := range users {
		roles[u.Role]++
	}
	for _, r := range []string{"admin", "customer", "restaurant", "courier"} {
		if roles[r] == 0 {
			t.Errorf("seed file has no %s account", r)
		}
	}
}

func TestParseUsersRejectsBrokenJSON(t *testing.T) {
	if _, err := ParseUsers([]byte(`{"users":`)); err == nil {
		t.Fatal("expected an error")
	}
}
