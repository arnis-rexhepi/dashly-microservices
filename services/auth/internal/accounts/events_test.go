package accounts

import (
	"encoding/json"
	"testing"
	"time"

	"dashly/contracts"
)

// Contract test: what auth publishes must match the shared schema, for every role.
func TestRegisteredEventMatchesContract(t *testing.T) {
	v, err := contracts.NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	for _, role := range allRoles {
		ev := registeredEvent(User{
			ID: "7c9e6679-7425-40de-944b-e07fc1f90ae7", Email: "arta@example.com",
			Name: "Arta Krasniqi", Role: role, CreatedAt: time.Now(),
		})
		if ev.Type != contracts.UserRegistered || ev.CorrelationID == "" {
			t.Fatalf("unexpected event %+v", ev)
		}
		if err := v.ValidateData(ev.Type, 1, ev.Data); err != nil {
			t.Fatalf("role %s: %v", role, err)
		}
	}
}

// The example message other services test against must describe the same data we send.
func TestRegisteredEventMatchesExampleShape(t *testing.T) {
	raw, err := contracts.Example(contracts.UserRegistered)
	if err != nil {
		t.Fatal(err)
	}
	var env contracts.Envelope
	if err := json.Unmarshal(raw, &env); err != nil {
		t.Fatal(err)
	}
	var data contracts.UserRegisteredV1
	if err := json.Unmarshal(env.Data, &data); err != nil {
		t.Fatal(err)
	}
	ev := registeredEvent(User{ID: data.UserID, Email: data.Email, Name: data.Name, Role: data.Role})
	if ev.Data != data {
		t.Fatalf("event data %+v differs from example %+v", ev.Data, data)
	}
}
