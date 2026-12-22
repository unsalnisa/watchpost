package main

import (
	"context"
	"errors"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	watchpost "github.com/unsalnisa/watchpost/sdk"
)

func env(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	role := env("ROLE", "shop")
	if role == "traffic" {
		runTraffic(ctx, env("SHOP_URL", "http://localhost:9000"))
		return
	}

	service := map[string]string{"shop": "shop", "payment": "payment"}[role]
	if service == "" {
		log.Fatalf("unknown ROLE: %s", role)
	}
	client, err := watchpost.New(ctx, env("WATCHPOST_URL", "http://localhost:8080"), service)
	if err != nil {
		log.Fatal(err)
	}
	slog.SetDefault(slog.New(client.LogHandler(slog.NewTextHandler(os.Stderr, nil))))

	mux := http.NewServeMux()
	if role == "shop" {
		pool, err := openShopDB(ctx, client,
			env("DATABASE_URL", "postgres://watchpost:watchpost_dev@localhost:5433/watchpost?sslmode=disable"))
		if err != nil {
			log.Fatal(err)
		}
		defer pool.Close()
		registerShop(mux, &shop{
			db:         pool,
			http:       &http.Client{Transport: client.Transport(http.DefaultTransport), Timeout: 3 * time.Second},
			paymentURL: env("PAYMENT_URL", "http://localhost:9001"),
		})
	} else {
		registerPayment(mux)
	}

	srv := &http.Server{
		Addr:              env("LISTEN_ADDR", ":9000"),
		Handler:           client.Middleware(mux),
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		slog.Info("service started", "address", srv.Addr)
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("server did not shut down cleanly: %v", err)
	}
	if err := client.Close(shutdownCtx); err != nil {
		log.Printf("could not send the last records: %v", err)
	}
}
