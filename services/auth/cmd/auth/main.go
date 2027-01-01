// Command auth runs the Dashly auth service: accounts, sign-in, sessions and
// the public keys other services use to verify access tokens.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"dashly/contracts"
	"dashly/kit/auth"
	kitconfig "dashly/kit/config"
	"dashly/kit/db"
	"dashly/kit/httpx"
	"dashly/kit/logx"
	"dashly/kit/messaging"
	"dashly/kit/metrics"
	"dashly/kit/outbox"
	"dashly/kit/telemetry"

	"dashly/auth/internal/accounts"
	"dashly/auth/internal/config"
	"dashly/auth/internal/httpapi"
	"dashly/auth/internal/password"
	"dashly/auth/internal/seed"
	"dashly/auth/internal/signing"
	"dashly/auth/internal/tokens"
	"dashly/auth/migrations"
)

const serviceName = "auth"

// version can be set at build time with -ldflags "-X main.version=...".
var version = "dev"

func main() {
	// Docker's health check runs the binary itself in this mode (see httpx.Healthcheck).
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(httpx.Healthcheck(kitconfig.String("PORT", config.DefaultPort)))
	}
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "auth:", err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// Tracing starts first so everything after it can be traced.
	shutdownTracing, err := telemetry.Setup(ctx, serviceName, version)
	if err != nil {
		return fmt.Errorf("start telemetry: %w", err)
	}
	defer func() {
		flushCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = shutdownTracing(flushCtx)
	}()

	log := logx.New(serviceName)
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	// Connect first: it waits for a database that is still starting, which the
	// migration step would not.
	pool, err := db.Connect(ctx, cfg.DatabaseURL, log)
	if err != nil {
		return err
	}
	defer pool.Close()
	// Auth only publishes events, so it needs the outbox but no inbox.
	if err := db.Migrate(ctx, cfg.DatabaseURL, migrations.FS, log, outbox.Schema); err != nil {
		return err
	}

	key, err := signing.LoadActiveKey(ctx, pool, cfg.JWTPrivateKey, log)
	if err != nil {
		return err
	}
	validator, err := contracts.NewValidator()
	if err != nil {
		return fmt.Errorf("load event schemas: %w", err)
	}

	svc := accounts.NewService(accounts.Config{
		Pool:       pool,
		Hasher:     password.NewHasher(password.DefaultParams),
		Issuer:     tokens.NewIssuer(key, cfg.AccessTokenTTL),
		Events:     outbox.NewWriter(serviceName, validator),
		RefreshTTL: cfg.RefreshTokenTTL,
		Log:        log,
	})

	if cfg.SeedDemoData {
		if err := seedDemoUsers(ctx, svc, cfg, log); err != nil {
			return err
		}
	}

	// Auth only publishes, so the client has no consumers.
	broker := messaging.NewClient(cfg.RabbitURL, serviceName, validator, log)
	relay := &outbox.Relay{Pool: pool, Publisher: broker, Log: log}

	rt := httpx.NewRouter(serviceName, log)
	rt.RegisterHealth(version, map[string]httpx.Check{
		"postgres": pool.Ping,
		"rabbitmq": broker.Healthy,
	})
	rt.Handle("GET "+httpx.MetricsPath, metrics.Handler())
	httpapi.NewHandler(svc, signing.NewKeySet(pool, key), auth.NewVerifier(cfg.JWKSURL),
		httpapi.CookieConfig{Secure: cfg.CookieSecure}, log).Mount(rt)

	var wg sync.WaitGroup
	wg.Go(func() {
		if err := broker.Run(ctx); err != nil {
			log.Error("rabbitmq client stopped", "error", err)
		}
	})
	wg.Go(func() { relay.Run(ctx) })
	wg.Go(func() { runCleanup(ctx, svc, log) })

	// Serve blocks until a shutdown signal, then drains open requests before the
	// background workers and the database pool are stopped.
	err = httpx.Serve(ctx, ":"+cfg.Port, rt.Handler(), log)
	stop()
	wg.Wait()
	log.Info("auth service stopped")
	return err
}

func seedDemoUsers(ctx context.Context, svc *accounts.Service, cfg config.Config, log *slog.Logger) error {
	users, err := seed.LoadUsers(cfg.SeedFile)
	if err != nil {
		return err
	}
	inserted, err := svc.SeedDemoUsers(ctx, users, cfg.DemoPassword)
	if err != nil {
		return fmt.Errorf("seed demo users: %w", err)
	}
	log.Info("demo users seeded", "inserted", inserted, "in_file", len(users))
	return nil
}

// runCleanup deletes stale login failures and expired refresh tokens now and then.
func runCleanup(ctx context.Context, svc *accounts.Service, log *slog.Logger) {
	ticker := time.NewTicker(10 * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := svc.Cleanup(ctx); err != nil && ctx.Err() == nil {
				log.Warn("cleanup failed", "error", err)
			}
		}
	}
}
