// Command order runs the order service: the order API and the saga that
// coordinates payment, restaurant and delivery.
package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"dashly/contracts"
	"dashly/kit/auth"
	"dashly/kit/config"
	"dashly/kit/db"
	"dashly/kit/httpx"
	"dashly/kit/logx"
	"dashly/kit/messaging"
	"dashly/kit/metrics"
	"dashly/kit/outbox"
	"dashly/kit/telemetry"
	"dashly/order/internal/api"
	orderconfig "dashly/order/internal/config"
	"dashly/order/internal/restaurant"
	"dashly/order/internal/service"
	"dashly/order/migrations"
)

const serviceName = "order"

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

func main() {
	// Docker's health check runs the binary itself in this mode (see httpx.Healthcheck).
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(httpx.Healthcheck(config.String("PORT", orderconfig.DefaultPort)))
	}
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "order service stopped:", err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Tracing starts first so everything after it can be traced.
	shutdownTracing, err := telemetry.Setup(ctx, serviceName, version)
	if err != nil {
		return fmt.Errorf("start tracing: %w", err)
	}
	defer func() {
		flushCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = shutdownTracing(flushCtx)
	}()
	log := logx.New(serviceName)

	cfg, err := orderconfig.Load()
	if err != nil {
		return err
	}

	pool, err := db.Connect(ctx, cfg.DatabaseURL, log)
	if err != nil {
		return err
	}
	defer pool.Close()
	// Order both publishes and consumes events, so it needs the outbox and the inbox.
	if err := db.Migrate(ctx, cfg.DatabaseURL, migrations.FS, log, outbox.Schema, outbox.InboxSchema); err != nil {
		return err
	}

	validator, err := contracts.NewValidator()
	if err != nil {
		return fmt.Errorf("load event schemas: %w", err)
	}
	svc := service.New(pool,
		outbox.NewWriter(serviceName, validator),
		restaurant.New(cfg.RestaurantURL, cfg.InternalToken, restaurant.Options{}, log),
		service.Config{PaymentTimeout: cfg.PaymentTimeout, RestaurantResponseTimeout: cfg.RestaurantResponseTimeout},
		log)

	broker := messaging.NewClient(cfg.RabbitMQURL, serviceName, validator, log)
	broker.AddConsumer(messaging.ConsumerSpec{Queue: service.Queue, Bindings: service.Bindings(), Handler: svc.HandleMessage})
	relay := &outbox.Relay{Pool: pool, Publisher: broker, Log: log, Inbox: true}

	rt := httpx.NewRouter(serviceName, log)
	rt.RegisterHealth(version, map[string]httpx.Check{"postgres": pool.Ping, "rabbitmq": broker.Healthy})
	rt.Handle("GET "+httpx.MetricsPath, metrics.Handler())
	api.Register(rt, svc, auth.NewVerifier(cfg.JWKSURL), log)

	// Background workers stop when ctx is cancelled: the broker finishes the
	// messages in flight, the relay and the timers end their current round.
	var wg sync.WaitGroup
	wg.Go(func() {
		if err := broker.Run(ctx); err != nil {
			log.Error("rabbitmq client stopped", "error", err)
		}
	})
	wg.Go(func() { relay.Run(ctx) })
	wg.Go(func() { svc.RunTimers(ctx, cfg.TimerInterval) })

	serveErr := httpx.Serve(ctx, ":"+cfg.Port, rt.Handler(), log)
	// If the server failed on its own, stop the workers too.
	stop()
	wg.Wait()
	log.Info("order service stopped")
	return serveErr
}
