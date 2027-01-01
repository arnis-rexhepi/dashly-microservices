// Package contracts gives Go services the same event schemas the Node and Python
// services use, plus typed structs for every message.
package contracts

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"path"
	"strings"
	"time"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

//go:embed schemas examples
var files embed.FS

const baseURL = "https://schemas.dashly.dev"

// Envelope is the wrapper every message on the bus travels in.
type Envelope struct {
	ID            string          `json:"id"`
	Type          string          `json:"type"`
	Version       int             `json:"version"`
	Source        string          `json:"source"`
	OccurredAt    time.Time       `json:"occurredAt"`
	CorrelationID string          `json:"correlationId,omitempty"`
	Data          json.RawMessage `json:"data"`
}

// RoutingKey is the key the message is published with, for example `order.created.v1`.
func (e Envelope) RoutingKey() string { return RoutingKey(e.Type, e.Version) }

// RoutingKey builds the topic routing key for a message name and version.
func RoutingKey(eventType string, version int) string {
	return fmt.Sprintf("%s.v%d", eventType, version)
}

// Validator checks envelopes and their data against the shared JSON Schemas.
type Validator struct {
	envelope *jsonschema.Schema
	byID     map[string]*jsonschema.Schema
}

// NewValidator compiles every embedded schema once.
func NewValidator() (*Validator, error) {
	c := jsonschema.NewCompiler()
	c.AssertFormat()

	var ids []string
	err := fs.WalkDir(files, "schemas", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(p, ".json") {
			return err
		}
		raw, err := files.ReadFile(p)
		if err != nil {
			return err
		}
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
		if err != nil {
			return fmt.Errorf("parse %s: %w", p, err)
		}
		id := baseURL + "/" + strings.TrimPrefix(p, "schemas/")
		if err := c.AddResource(id, doc); err != nil {
			return fmt.Errorf("add %s: %w", p, err)
		}
		ids = append(ids, id)
		return nil
	})
	if err != nil {
		return nil, err
	}

	v := &Validator{byID: make(map[string]*jsonschema.Schema, len(ids))}
	for _, id := range ids {
		sch, err := c.Compile(id)
		if err != nil {
			return nil, fmt.Errorf("compile %s: %w", id, err)
		}
		v.byID[id] = sch
	}
	v.envelope = v.byID[baseURL+"/envelope.json"]
	return v, nil
}

// Knows reports whether a schema exists for this message name and version.
func (v *Validator) Knows(eventType string, version int) bool {
	_, ok := v.byID[dataSchemaID(eventType, version)]
	return ok
}

// Validate parses raw message bytes and checks the envelope and its data.
func (v *Validator) Validate(raw []byte) (Envelope, error) {
	var env Envelope
	inst, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
	if err != nil {
		return env, fmt.Errorf("message is not valid JSON: %w", err)
	}
	if err := v.envelope.Validate(inst); err != nil {
		return env, fmt.Errorf("envelope: %w", err)
	}
	if err := json.Unmarshal(raw, &env); err != nil {
		return env, fmt.Errorf("decode envelope: %w", err)
	}
	sch, ok := v.byID[dataSchemaID(env.Type, env.Version)]
	if !ok {
		return env, fmt.Errorf("no schema for %s", env.RoutingKey())
	}
	data, err := jsonschema.UnmarshalJSON(bytes.NewReader(env.Data))
	if err != nil {
		return env, fmt.Errorf("decode data: %w", err)
	}
	if err := sch.Validate(data); err != nil {
		return env, fmt.Errorf("%s data: %w", env.RoutingKey(), err)
	}
	return env, nil
}

// ValidateData checks a payload the caller is about to publish.
func (v *Validator) ValidateData(eventType string, version int, data any) error {
	sch, ok := v.byID[dataSchemaID(eventType, version)]
	if !ok {
		return fmt.Errorf("no schema for %s", RoutingKey(eventType, version))
	}
	raw, err := json.Marshal(data)
	if err != nil {
		return err
	}
	inst, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
	if err != nil {
		return err
	}
	return sch.Validate(inst)
}

// Example returns the bundled sample message for an event, used by contract tests.
func Example(eventType string) ([]byte, error) {
	return files.ReadFile(path.Join("examples", RoutingKey(eventType, 1)+".json"))
}

func dataSchemaID(eventType string, version int) string {
	return fmt.Sprintf("%s/events/%s.json", baseURL, RoutingKey(eventType, version))
}
