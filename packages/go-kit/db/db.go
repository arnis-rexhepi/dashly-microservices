// Package db opens traced Postgres pools and runs embedded migrations.
package db

import (
	"context"
	"database/sql"
	"fmt"
	"io/fs"
	"log/slog"
	"time"

	"github.com/exaring/otelpgx"
	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib" // registers the "pgx" driver used by goose
	"github.com/pressly/goose/v3"
)

// Connect opens a pool whose queries show up as spans in traces. It retries for a
// while, because in Docker Compose the database may still be starting.
func Connect(ctx context.Context, url string, log *slog.Logger) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	cfg.ConnConfig.Tracer = otelpgx.NewTracer()
	cfg.MaxConnLifetime = 30 * time.Minute

	var pool *pgxpool.Pool
	backoff := 500 * time.Millisecond
	for attempt := 1; ; attempt++ {
		pool, err = pgxpool.NewWithConfig(ctx, cfg)
		if err == nil {
			if err = pool.Ping(ctx); err == nil {
				return pool, nil
			}
			pool.Close()
		}
		if attempt == 10 {
			return nil, fmt.Errorf("connect to database: %w", err)
		}
		log.Warn("database not ready, retrying", "attempt", attempt, "error", err)
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, 5*time.Second)
	}
}

// Migrate applies the shared schemas first (for example outbox.Schema), then every
// pending migration of the service from fsys (usually an embed.FS).
//
// Shared schemas are not versioned: they run on every start, so they must only use
// idempotent statements such as CREATE TABLE IF NOT EXISTS. That keeps them out of
// the service's own migration numbering.
func Migrate(ctx context.Context, url string, fsys fs.FS, log *slog.Logger, shared ...fs.FS) error {
	sqlDB, err := sql.Open("pgx", url)
	if err != nil {
		return err
	}
	defer sqlDB.Close()

	for _, schema := range shared {
		provider, err := goose.NewProvider(goose.DialectPostgres, sqlDB, schema, goose.WithDisableVersioning(true))
		if err != nil {
			return fmt.Errorf("load shared schema: %w", err)
		}
		if _, err := provider.Up(ctx); err != nil {
			return fmt.Errorf("apply shared schema: %w", err)
		}
	}

	provider, err := goose.NewProvider(goose.DialectPostgres, sqlDB, fsys)
	if err != nil {
		return fmt.Errorf("load migrations: %w", err)
	}
	results, err := provider.Up(ctx)
	if err != nil {
		return fmt.Errorf("run migrations: %w", err)
	}
	for _, r := range results {
		log.Info("migration applied", "version", r.Source.Version, "file", r.Source.Path)
	}
	return nil
}
