// Package migrations embeds the SQL migrations so the binary can apply them at startup.
package migrations

import "embed"

// FS holds every migration file, in goose format.
//
//go:embed *.sql
var FS embed.FS
