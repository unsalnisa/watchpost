package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const maxAttributesLen = 16000

type LogEntry struct {
	ID         int64           `json:"id"`
	Service    string          `json:"service"`
	Level      string          `json:"level"`
	Message    string          `json:"message"`
	TraceID    string          `json:"trace_id"`
	Attributes json.RawMessage `json:"attributes"`
	Timestamp  time.Time       `json:"timestamp"`
}

func (l *LogEntry) normalize() error {
	l.Level = strings.ToLower(l.Level)
	switch l.Level {
	case "debug", "info", "warn", "error":
	default:
		return fmt.Errorf("level must be debug, info, warn, or error")
	}
	l.Service = cleanText(l.Service, 200)
	if l.Service == "" {
		return fmt.Errorf("service is required")
	}
	l.Message = cleanText(l.Message, 4000)
	l.TraceID = validTraceID(l.TraceID)
	if l.Timestamp.IsZero() {
		l.Timestamp = time.Now().UTC()
	}

	var attrs map[string]any
	if len(l.Attributes) > maxAttributesLen {
		attrs = map[string]any{"_truncated": true}
	} else if len(l.Attributes) > 0 {
		if err := json.Unmarshal(l.Attributes, &attrs); err != nil {
			return fmt.Errorf("attributes must be a JSON object")
		}
	}
	l.Attributes = encodeAttributes(attrs)
	return nil
}

func encodeAttributes(attrs map[string]any) json.RawMessage {
	if attrs == nil {
		return json.RawMessage("{}")
	}
	b, err := json.Marshal(stripNUL(attrs))
	if err != nil {
		return json.RawMessage("{}")
	}
	return b
}

func stripNUL(v any) any {
	switch t := v.(type) {
	case string:
		return strings.ReplaceAll(t, "\x00", "")
	case []any:
		for i := range t {
			t[i] = stripNUL(t[i])
		}
		return t
	case map[string]any:
		out := make(map[string]any, len(t))
		for k, val := range t {
			out[strings.ReplaceAll(k, "\x00", "")] = stripNUL(val)
		}
		return out
	}
	return v
}

func (s *eventStore) addLogs(ctx context.Context, logs []LogEntry) error {
	_, err := s.pool.CopyFrom(ctx, pgx.Identifier{"logs"},
		[]string{"service", "level", "message", "trace_id", "attributes", "occurred_at"},
		pgx.CopyFromSlice(len(logs), func(i int) ([]any, error) {
			l := logs[i]
			return []any{l.Service, l.Level, l.Message, l.TraceID, l.Attributes, l.Timestamp}, nil
		}))
	return err
}

func handleCreateLogs(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var logs []LogEntry
		if !decodeJSON(w, r, 4<<20, &logs) {
			return
		}
		if len(logs) == 0 || len(logs) > maxBatchSize {
			writeError(w, http.StatusUnprocessableEntity, fmt.Sprintf("batch must contain 1 to %d logs", maxBatchSize))
			return
		}
		for i := range logs {
			if err := logs[i].normalize(); err != nil {
				writeError(w, http.StatusUnprocessableEntity, fmt.Sprintf("log %d: %v", i+1, err))
				return
			}
		}
		if err := store.addLogs(r.Context(), logs); err != nil {
			serverError(w, "could not save logs", err)
			return
		}
		ingested.WithLabelValues("log").Add(float64(len(logs)))
		writeJSON(w, http.StatusCreated, map[string]int{"accepted": len(logs)})
	}
}

func handleListLogs(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		window, ok := parseWindow(w, r)
		if !ok {
			return
		}
		limit, ok := parseLimit(w, r, 100, 500)
		if !ok {
			return
		}
		q := r.URL.Query()
		since := time.Now().Add(-window)
		if q.Get("trace_id") != "" {
			since = time.Time{}
		}
		rows, err := store.pool.Query(r.Context(), `
			SELECT id, service, level, message, trace_id, attributes, occurred_at FROM logs
			WHERE occurred_at >= $1
			  AND ($2 = '' OR service = $2)
			  AND ($3 = '' OR level = $3)
			  AND ($4 = '' OR trace_id = $4)
			  AND ($5 = '' OR strpos(lower(message), lower($5)) > 0)
			ORDER BY occurred_at DESC, id DESC LIMIT $6`,
			since, q.Get("service"), q.Get("level"), q.Get("trace_id"), q.Get("q"), limit)
		if err != nil {
			serverError(w, "could not list logs", err)
			return
		}
		logs, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (LogEntry, error) {
			var l LogEntry
			err := row.Scan(&l.ID, &l.Service, &l.Level, &l.Message, &l.TraceID, &l.Attributes, &l.Timestamp)
			return l, err
		})
		if err != nil {
			serverError(w, "could not list logs", err)
			return
		}
		writeJSON(w, http.StatusOK, logs)
	}
}
