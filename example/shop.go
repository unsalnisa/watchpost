package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"strconv"

	"github.com/exaring/otelpgx"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	watchpost "github.com/unsalnisa/watchpost/sdk"
)

type product struct {
	ID    int     `json:"id"`
	Name  string  `json:"name"`
	Price float64 `json:"price"`
}

type shop struct {
	db         *pgxpool.Pool
	http       *http.Client
	paymentURL string
}

func openShopDB(ctx context.Context, client *watchpost.Client, url string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		return nil, err
	}
	setup, err := pgx.ConnectConfig(ctx, cfg.ConnConfig)
	if err != nil {
		return nil, err
	}
	defer setup.Close(ctx)
	_, err = setup.Exec(ctx, `
		SELECT pg_advisory_lock(7270002);
		CREATE SCHEMA IF NOT EXISTS shop;
		CREATE TABLE IF NOT EXISTS shop.products (id INT PRIMARY KEY, name TEXT NOT NULL, price NUMERIC(10, 2) NOT NULL);
		INSERT INTO shop.products SELECT g, 'Product ' || g, 10 + g FROM generate_series(1, 100) g WHERE g <> 13
		ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;`)
	if err != nil {
		return nil, fmt.Errorf("could not create shop tables: %w", err)
	}

	cfg.ConnConfig.Tracer = otelpgx.NewTracer(
		otelpgx.WithTracerProvider(client.TracerProvider()),
		otelpgx.WithDisableConnectionDetailsInAttributes())
	return pgxpool.NewWithConfig(ctx, cfg)
}

func registerShop(mux *http.ServeMux, s *shop) {
	mux.HandleFunc("GET /products/{id}", s.getProduct)
	mux.HandleFunc("GET /search", s.search)
	mux.HandleFunc("POST /checkout", s.checkout)
}

func (s *shop) findProduct(ctx context.Context, id int) (*product, error) {
	var p product
	err := s.db.QueryRow(ctx, `SELECT id, name, price FROM shop.products WHERE id = $1`, id).
		Scan(&p.ID, &p.Name, &p.Price)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &p, err
}

func (s *shop) getProduct(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "invalid product", http.StatusBadRequest)
		return
	}
	p, err := s.findProduct(r.Context(), id)
	if err != nil {
		fail(w, r, "could not read product", err)
		return
	}
	slog.InfoContext(r.Context(), "product viewed", "product", p.Name)
	writeJSON(w, p)
}

func (s *shop) search(w http.ResponseWriter, r *http.Request) {
	delay := 0.02 + rand.Float64()*0.05
	if rand.IntN(100) < 5 {
		delay = 1.5 + rand.Float64()
		slog.WarnContext(r.Context(), "search index unavailable, running a full scan")
	}
	rows, err := s.db.Query(r.Context(), `
		WITH delay AS MATERIALIZED (SELECT pg_sleep($1))
		SELECT id, name, price FROM shop.products, delay
		WHERE name ILIKE '%' || $2 || '%' ORDER BY price LIMIT 10`, delay, r.URL.Query().Get("q"))
	if err != nil {
		fail(w, r, "search failed", err)
		return
	}
	products, err := pgx.CollectRows(rows, pgx.RowToStructByPos[product])
	if err != nil {
		fail(w, r, "search failed", err)
		return
	}
	writeJSON(w, products)
}

func (s *shop) checkout(w http.ResponseWriter, r *http.Request) {
	order := rand.IntN(100000)
	p, err := s.findProduct(r.Context(), 1+rand.IntN(12))
	if err != nil {
		fail(w, r, "could not read product", err)
		return
	}
	if err := s.pay(r.Context(), order, p.Price); err != nil {
		fail(w, r, "payment failed", fmt.Errorf("order %d: %w", order, err))
		return
	}
	slog.InfoContext(r.Context(), "order completed", "order", order, "amount", p.Price)
	writeJSON(w, map[string]any{"order": order, "status": "paid"})
}

func (s *shop) pay(ctx context.Context, order int, amount float64) error {
	body, err := json.Marshal(map[string]any{"order": order, "amount": amount})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.paymentURL+"/charge", bytes.NewReader(body))
	if err != nil {
		return err
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return fmt.Errorf("could not reach payment service: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("payment service returned %d", resp.StatusCode)
	}
	return nil
}

func fail(w http.ResponseWriter, r *http.Request, message string, err error) {
	watchpost.CaptureError(r.Context(), err)
	slog.ErrorContext(r.Context(), message, "error", err)
	http.Error(w, message, http.StatusInternalServerError)
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}
