package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"github.com/unsalnisa/watchpost/backend/internal/db"
)

type Event struct {
	ID         int64     `json:"id"`
	Service    string    `json:"service"`
	Method     string    `json:"method"`
	Endpoint   string    `json:"endpoint"`
	StatusCode int       `json:"status_code"`
	DurationMs float64   `json:"duration_ms"`
	Timestamp  time.Time `json:"timestamp"`
	ReceivedAt time.Time `json:"received_at"`

	Error        *ErrorInfo `json:"error,omitempty"`
	TraceID      string     `json:"trace_id,omitempty"`
	ErrorGroupID *int64     `json:"error_group_id,omitempty"`
}

type eventStore struct {
	pool *pgxpool.Pool
}

func (s *eventStore) add(ctx context.Context, e Event) (Event, error) {
	events := []Event{e}
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := assignErrorGroups(ctx, tx, events); err != nil {
			return err
		}
		e = events[0]
		return tx.QueryRow(ctx, `
			INSERT INTO events (service, method, endpoint, status_code, duration_ms, occurred_at,
			                    error_group_id, error_message, trace_id)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			RETURNING id, received_at`,
			e.Service, e.Method, e.Endpoint, e.StatusCode, e.DurationMs, e.Timestamp,
			e.ErrorGroupID, errorMessage(e), e.TraceID,
		).Scan(&e.ID, &e.ReceivedAt)
	})
	return e, err
}

func (s *eventStore) list(ctx context.Context, service string, limit int) ([]Event, error) {
	query := `SELECT id, service, method, endpoint, status_code, duration_ms, occurred_at, received_at, error_group_id, trace_id
	          FROM events`
	args := []any{}

	if service != "" {
		args = append(args, service)
		query += ` WHERE service = $1`
	}
	args = append(args, limit)
	query += ` ORDER BY occurred_at DESC LIMIT $` + strconv.Itoa(len(args))

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	events := []Event{}
	for rows.Next() {
		var e Event
		if err := rows.Scan(&e.ID, &e.Service, &e.Method, &e.Endpoint,
			&e.StatusCode, &e.DurationMs, &e.Timestamp, &e.ReceivedAt, &e.ErrorGroupID, &e.TraceID); err != nil {
			return nil, err
		}
		events = append(events, e)
	}
	return events, rows.Err()
}

func env(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	retentionDays, err := strconv.Atoi(env("RETENTION_DAYS", "30"))
	if err != nil || retentionDays < 1 {
		return errors.New("RETENTION_DAYS must be a positive number")
	}

	pool, err := db.Connect(ctx, env("DATABASE_URL", "postgres://watchpost:watchpost_dev@localhost:5433/watchpost?sslmode=disable"))
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		return err
	}
	registerPoolMetrics(pool)

	store := &eventStore{pool: pool}
	cache := newResponseCache(env("REDIS_ADDR", "localhost:6379"), 5*time.Second)
	defer cache.client.Close()

	var background sync.WaitGroup
	background.Go(func() { store.runAlerts(ctx, 15*time.Second) })
	background.Go(func() { store.runRetention(ctx, time.Duration(retentionDays)*24*time.Hour) })

	srv := &http.Server{
		Addr:              env("LISTEN_ADDR", ":8080"),
		Handler:           observe(http.NewCrossOriginProtection().Handler(routes(store, cache))),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	failed := make(chan error, 1)
	go func() {
		log.Printf("Watchpost API listening on %s", srv.Addr)
		failed <- srv.ListenAndServe()
	}()

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	err = srv.Shutdown(shutdownCtx)
	background.Wait()
	return err
}

func routes(store *eventStore, cache *responseCache) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", handleHealth(store.pool))
	mux.Handle("GET /metrics", promhttp.Handler())

	mux.HandleFunc("POST /v1/traces", handleOTLPTraces(store))
	mux.HandleFunc("POST /api/v1/events", handleCreateEvent(store))
	mux.HandleFunc("POST /api/v1/events/batch", handleCreateBatch(store))
	mux.HandleFunc("POST /api/v1/logs/batch", handleCreateLogs(store))

	mux.HandleFunc("GET /api/v1/services", cache.wrap(handleListServices(store)))
	mux.HandleFunc("GET /api/v1/overview", cache.wrap(handleOverview(store)))
	mux.HandleFunc("GET /api/v1/timeseries", cache.wrap(handleTimeseries(store)))
	mux.HandleFunc("GET /api/v1/stats", cache.wrap(handleStats(store)))
	mux.HandleFunc("GET /api/v1/queries", cache.wrap(handleListQueries(store)))
	mux.HandleFunc("GET /api/v1/events", handleListEvents(store))
	mux.HandleFunc("GET /api/v1/logs", handleListLogs(store))
	mux.HandleFunc("GET /api/v1/traces", handleListTraces(store))
	mux.HandleFunc("GET /api/v1/traces/{id}", handleGetTrace(store))

	mux.HandleFunc("GET /api/v1/errors", handleListErrors(store))
	mux.HandleFunc("GET /api/v1/errors/{id}", handleGetError(store))
	mux.HandleFunc("PATCH /api/v1/errors/{id}", handleUpdateError(store))

	mux.HandleFunc("GET /api/v1/alerts/rules", handleListAlertRules(store))
	mux.HandleFunc("POST /api/v1/alerts/rules", handleCreateAlertRule(store))
	mux.HandleFunc("PATCH /api/v1/alerts/rules/{id}", handleUpdateAlertRule(store))
	mux.HandleFunc("DELETE /api/v1/alerts/rules/{id}", handleDeleteAlertRule(store))
	mux.HandleFunc("GET /api/v1/alerts/incidents", handleListIncidents(store))
	return mux
}

func handleHealth(pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := pool.Ping(ctx); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{
				"status": "degraded", "database": "down",
			})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "database": "up"})
	}
}

func handleCreateEvent(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var e Event
		if !decodeJSON(w, r, 1<<20, &e) {
			return
		}
		if err := validateEvent(e); err != nil {
			writeError(w, http.StatusUnprocessableEntity, err.Error())
			return
		}
		e.TraceID = validTraceID(e.TraceID)
		if e.Timestamp.IsZero() {
			e.Timestamp = time.Now().UTC()
		}

		saved, err := store.add(r.Context(), e)
		if err != nil {
			log.Printf("could not save event: %v", err)
			writeError(w, http.StatusInternalServerError, "could not save event")
			return
		}
		ingested.WithLabelValues("event").Inc()
		writeJSON(w, http.StatusCreated, saved)
	}
}

func handleListEvents(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()

		limit, ok := parseLimit(w, r, 50, 500)
		if !ok {
			return
		}

		events, err := store.list(r.Context(), q.Get("service"), limit)
		if err != nil {
			log.Printf("could not list events: %v", err)
			writeError(w, http.StatusInternalServerError, "could not list events")
			return
		}
		writeJSON(w, http.StatusOK, events)
	}
}

func validateEvent(e Event) error {
	switch {
	case e.Service == "":
		return errors.New("service is required")
	case e.Endpoint == "":
		return errors.New("endpoint is required")
	case e.Method == "":
		return errors.New("method is required")
	case e.StatusCode < 100 || e.StatusCode > 599:
		return errors.New("status_code must be between 100 and 599")
	case e.DurationMs < 0:
		return errors.New("duration_ms must not be negative")
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
