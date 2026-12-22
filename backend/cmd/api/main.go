package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"gozcu/backend/internal/db"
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
}

type eventStore struct {
	pool *pgxpool.Pool
}

func (s *eventStore) add(ctx context.Context, e Event) (Event, error) {
	err := s.pool.QueryRow(ctx, `
		INSERT INTO events (service, method, endpoint, status_code, duration_ms, occurred_at)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, received_at`,
		e.Service, e.Method, e.Endpoint, e.StatusCode, e.DurationMs, e.Timestamp,
	).Scan(&e.ID, &e.ReceivedAt)
	return e, err
}

func (s *eventStore) list(ctx context.Context, service string, limit int) ([]Event, error) {
	query := `SELECT id, service, method, endpoint, status_code, duration_ms, occurred_at, received_at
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
			&e.StatusCode, &e.DurationMs, &e.Timestamp, &e.ReceivedAt); err != nil {
			return nil, err
		}
		events = append(events, e)
	}
	return events, rows.Err()
}

func main() {
	ctx := context.Background()

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = "postgres://gozcu:gozcu_dev@localhost:5433/gozcu?sslmode=disable"
	}

	pool, err := db.Connect(ctx, dbURL)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		log.Fatal(err)
	}

	store := &eventStore{pool: pool}
	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", handleHealth(pool))
	mux.HandleFunc("POST /api/v1/events", handleCreateEvent(store))
	mux.HandleFunc("POST /api/v1/events/batch", handleCreateBatch(store))
	mux.HandleFunc("GET /api/v1/events", handleListEvents(store))
	mux.HandleFunc("GET /api/v1/stats", handleStats(store))

	addr := ":8080"
	log.Printf("Gözcü API %s adresinde dinliyor", addr)
	if err := http.ListenAndServe(addr, logRequests(mux)); err != nil {
		log.Fatal(err)
	}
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
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)

		var e Event
		dec := json.NewDecoder(r.Body)
		dec.DisallowUnknownFields()
		if err := dec.Decode(&e); err != nil {
			writeError(w, http.StatusBadRequest, "geçersiz JSON: "+err.Error())
			return
		}
		if err := validateEvent(e); err != nil {
			writeError(w, http.StatusUnprocessableEntity, err.Error())
			return
		}
		if e.Timestamp.IsZero() {
			e.Timestamp = time.Now().UTC()
		}

		saved, err := store.add(r.Context(), e)
		if err != nil {
			log.Printf("olay kaydedilemedi: %v", err)
			writeError(w, http.StatusInternalServerError, "olay kaydedilemedi")
			return
		}
		writeJSON(w, http.StatusCreated, saved)
	}
}

func handleListEvents(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()

		limit := 50
		if s := q.Get("limit"); s != "" {
			n, err := strconv.Atoi(s)
			if err != nil || n < 1 || n > 500 {
				writeError(w, http.StatusBadRequest, "limit 1-500 arasında bir sayı olmalı")
				return
			}
			limit = n
		}

		events, err := store.list(r.Context(), q.Get("service"), limit)
		if err != nil {
			log.Printf("olaylar listelenemedi: %v", err)
			writeError(w, http.StatusInternalServerError, "olaylar listelenemedi")
			return
		}
		writeJSON(w, http.StatusOK, events)
	}
}

func validateEvent(e Event) error {
	switch {
	case e.Service == "":
		return errors.New("service zorunlu")
	case e.Endpoint == "":
		return errors.New("endpoint zorunlu")
	case e.Method == "":
		return errors.New("method zorunlu")
	case e.StatusCode < 100 || e.StatusCode > 599:
		return errors.New("status_code 100-599 arasında olmalı")
	case e.DurationMs < 0:
		return errors.New("duration_ms negatif olamaz")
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

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s %v", r.Method, r.URL.Path, time.Since(start))
	})
}
