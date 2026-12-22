package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

const maxBatchSize = 1000

func (s *eventStore) addBatch(ctx context.Context, events []Event) error {
	_, err := s.pool.CopyFrom(ctx,
		pgx.Identifier{"events"},
		[]string{"service", "method", "endpoint", "status_code", "duration_ms", "occurred_at"},
		pgx.CopyFromSlice(len(events), func(i int) ([]any, error) {
			e := events[i]
			return []any{e.Service, e.Method, e.Endpoint, e.StatusCode, e.DurationMs, e.Timestamp}, nil
		}))
	return err
}

func handleCreateBatch(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)

		var events []Event
		dec := json.NewDecoder(r.Body)
		dec.DisallowUnknownFields()
		if err := dec.Decode(&events); err != nil {
			writeError(w, http.StatusBadRequest, "geçersiz JSON: "+err.Error())
			return
		}
		if len(events) == 0 || len(events) > maxBatchSize {
			writeError(w, http.StatusUnprocessableEntity,
				fmt.Sprintf("pakette 1-%d olay olmalı", maxBatchSize))
			return
		}
		for i := range events {
			if err := validateEvent(events[i]); err != nil {
				writeError(w, http.StatusUnprocessableEntity, fmt.Sprintf("%d. olay: %v", i+1, err))
				return
			}
			if events[i].Timestamp.IsZero() {
				events[i].Timestamp = time.Now().UTC()
			}
		}

		if err := store.addBatch(r.Context(), events); err != nil {
			log.Printf("paket kaydedilemedi: %v", err)
			writeError(w, http.StatusInternalServerError, "paket kaydedilemedi")
			return
		}
		writeJSON(w, http.StatusCreated, map[string]int{"accepted": len(events)})
	}
}
