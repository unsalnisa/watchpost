package main

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

const maxBatchSize = 1000

func (s *eventStore) addBatch(ctx context.Context, events []Event) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if err := assignErrorGroups(ctx, tx, events); err != nil {
			return err
		}
		_, err := tx.CopyFrom(ctx,
			pgx.Identifier{"events"},
			[]string{"service", "method", "endpoint", "status_code", "duration_ms", "occurred_at",
				"error_group_id", "error_message", "trace_id"},
			pgx.CopyFromSlice(len(events), func(i int) ([]any, error) {
				e := events[i]
				return []any{e.Service, e.Method, e.Endpoint, e.StatusCode, e.DurationMs, e.Timestamp,
					e.ErrorGroupID, errorMessage(e), e.TraceID}, nil
			}))
		return err
	})
}

func handleCreateBatch(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var events []Event
		if !decodeJSON(w, r, 4<<20, &events) {
			return
		}
		if len(events) == 0 || len(events) > maxBatchSize {
			writeError(w, http.StatusUnprocessableEntity,
				fmt.Sprintf("batch must contain 1 to %d events", maxBatchSize))
			return
		}
		for i := range events {
			if err := validateEvent(events[i]); err != nil {
				writeError(w, http.StatusUnprocessableEntity, fmt.Sprintf("event %d: %v", i+1, err))
				return
			}
			events[i].TraceID = validTraceID(events[i].TraceID)
			if events[i].Timestamp.IsZero() {
				events[i].Timestamp = time.Now().UTC()
			}
		}

		if err := store.addBatch(r.Context(), events); err != nil {
			serverError(w, "could not save batch", err)
			return
		}
		ingested.WithLabelValues("event").Add(float64(len(events)))
		writeJSON(w, http.StatusCreated, map[string]int{"accepted": len(events)})
	}
}
