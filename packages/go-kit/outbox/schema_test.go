package outbox_test

import (
	"io/fs"
	"regexp"
	"strings"
	"testing"

	"dashly/kit/outbox"
)

// The shared schemas run on every start of every service, against databases that
// may already have the tables, so each CREATE must be safe to repeat.
func TestSharedSchemasAreIdempotent(t *testing.T) {
	create := regexp.MustCompile(`(?i)\bCREATE\s+(UNIQUE\s+)?(TABLE|INDEX)\b`)
	safe := regexp.MustCompile(`(?i)\bCREATE\s+(UNIQUE\s+)?(TABLE|INDEX)\s+IF\s+NOT\s+EXISTS\b`)
	for name, schema := range map[string]fs.FS{"outbox": outbox.Schema, "inbox": outbox.InboxSchema} {
		files, err := fs.Glob(schema, "*.sql")
		if err != nil || len(files) == 0 {
			t.Fatalf("%s: no schema files (%v)", name, err)
		}
		for _, file := range files {
			raw, err := fs.ReadFile(schema, file)
			if err != nil {
				t.Fatal(err)
			}
			sql := string(raw)
			if !strings.HasPrefix(sql, "-- +goose Up") {
				t.Errorf("%s/%s must start with the goose Up annotation", name, file)
			}
			if strings.Contains(sql, "+goose Down") {
				t.Errorf("%s/%s must not have a Down section: shared schemas are never rolled back", name, file)
			}
			if n, ok := len(create.FindAllString(sql, -1)), len(safe.FindAllString(sql, -1)); n == 0 || n != ok {
				t.Errorf("%s/%s: every CREATE must use IF NOT EXISTS (%d of %d do)", name, file, ok, n)
			}
		}
	}
}
