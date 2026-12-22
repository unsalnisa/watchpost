package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	maxMessageLen = 1000
	maxStackLen   = 8000
)

type ErrorInfo struct {
	Type    string `json:"type"`
	Message string `json:"message"`
	Stack   string `json:"stack,omitempty"`
}

type ErrorGroup struct {
	ID          int64      `json:"id"`
	Service     string     `json:"service"`
	Type        string     `json:"type"`
	Title       string     `json:"title"`
	Method      string     `json:"method"`
	Endpoint    string     `json:"endpoint"`
	Count       int64      `json:"count"`
	FirstSeen   time.Time  `json:"first_seen"`
	LastSeen    time.Time  `json:"last_seen"`
	LastMessage string     `json:"last_message"`
	ResolvedAt  *time.Time `json:"resolved_at"`
}

var variableParts = regexp.MustCompile(
	`(?i)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|0x[0-9a-f]+|\b[0-9a-f]{16,}\b|[0-9]+`)

func normalizeMessage(msg string) string {
	return variableParts.ReplaceAllString(msg, "#")
}

func fingerprint(e Event, title string) string {
	sum := sha256.Sum256([]byte(strings.Join([]string{e.Error.Type, e.Method, e.Endpoint, title}, "\x00")))
	return hex.EncodeToString(sum[:])
}

func cleanText(s string, max int) string {
	if len(s) > max {
		s = s[:max]
	}
	return strings.ToValidUTF8(strings.ReplaceAll(s, "\x00", ""), "")
}

type groupKey struct{ service, fingerprint string }

type groupUpdate struct {
	key         groupKey
	title       string
	last        Event
	count       int64
	first       time.Time
	eventsIndex []int
}

func assignErrorGroups(ctx context.Context, tx pgx.Tx, events []Event) error {
	groups := map[groupKey]*groupUpdate{}
	for i := range events {
		e := &events[i]
		e.ErrorGroupID = nil
		if e.Error == nil {
			continue
		}
		info := ErrorInfo{
			Type:    cleanText(e.Error.Type, 50),
			Message: cleanText(e.Error.Message, maxMessageLen),
			Stack:   cleanText(e.Error.Stack, maxStackLen),
		}
		if info.Type == "" {
			info.Type = "error"
		}
		if info.Message == "" {
			info.Message = "(mesaj yok)"
		}
		e.Error = &info

		title := normalizeMessage(info.Message)
		key := groupKey{e.Service, fingerprint(*e, title)}
		g := groups[key]
		if g == nil {
			g = &groupUpdate{key: key, title: title, last: *e, first: e.Timestamp}
			groups[key] = g
		}
		g.count++
		g.eventsIndex = append(g.eventsIndex, i)
		if e.Timestamp.Before(g.first) {
			g.first = e.Timestamp
		}
		if e.Timestamp.After(g.last.Timestamp) {
			g.last = *e
		}
	}

	ordered := make([]*groupUpdate, 0, len(groups))
	for _, g := range groups {
		ordered = append(ordered, g)
	}
	sort.Slice(ordered, func(i, j int) bool {
		a, b := ordered[i].key, ordered[j].key
		if a.service != b.service {
			return a.service < b.service
		}
		return a.fingerprint < b.fingerprint
	})

	for _, g := range ordered {
		var id int64
		err := tx.QueryRow(ctx, `
			INSERT INTO error_groups AS g
			    (service, fingerprint, type, title, method, endpoint,
			     count, first_seen, last_seen, last_message, last_stack)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
			ON CONFLICT (service, fingerprint) DO UPDATE SET
			    count        = g.count + EXCLUDED.count,
			    first_seen   = LEAST(g.first_seen, EXCLUDED.first_seen),
			    last_seen    = GREATEST(g.last_seen, EXCLUDED.last_seen),
			    last_message = CASE WHEN EXCLUDED.last_seen >= g.last_seen THEN EXCLUDED.last_message ELSE g.last_message END,
			    last_stack   = CASE WHEN EXCLUDED.last_seen >= g.last_seen THEN EXCLUDED.last_stack ELSE g.last_stack END,
			    -- Çözüldü denmişti ama sonra tekrar oldu: yeniden aç.
			    resolved_at  = CASE WHEN EXCLUDED.last_seen > g.resolved_at THEN NULL ELSE g.resolved_at END
			RETURNING id`,
			g.key.service, g.key.fingerprint, g.last.Error.Type, g.title, g.last.Method, g.last.Endpoint,
			g.count, g.first, g.last.Timestamp, g.last.Error.Message, g.last.Error.Stack,
		).Scan(&id)
		if err != nil {
			return err
		}
		for _, i := range g.eventsIndex {
			events[i].ErrorGroupID = &id
		}
	}
	return nil
}

func errorMessage(e Event) *string {
	if e.Error == nil {
		return nil
	}
	return &e.Error.Message
}

const errorGroupColumns = `id, service, type, title, method, endpoint,
	count, first_seen, last_seen, last_message, resolved_at`

func (g *ErrorGroup) fields() []any {
	return []any{&g.ID, &g.Service, &g.Type, &g.Title, &g.Method, &g.Endpoint,
		&g.Count, &g.FirstSeen, &g.LastSeen, &g.LastMessage, &g.ResolvedAt}
}

func handleListErrors(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		status := r.URL.Query().Get("status")
		if status == "" {
			status = "open"
		}
		filter, ok := map[string]string{
			"open":     "resolved_at IS NULL",
			"resolved": "resolved_at IS NOT NULL",
			"all":      "TRUE",
		}[status]
		if !ok {
			writeError(w, http.StatusBadRequest, "status open, resolved veya all olmalı")
			return
		}

		rows, err := store.pool.Query(r.Context(), `SELECT `+errorGroupColumns+` FROM error_groups
			WHERE `+filter+` AND ($1 = '' OR service = $1)
			ORDER BY last_seen DESC LIMIT 100`, r.URL.Query().Get("service"))
		if err != nil {
			serverError(w, "hatalar listelenemedi", err)
			return
		}
		defer rows.Close()

		groups := []ErrorGroup{}
		for rows.Next() {
			var g ErrorGroup
			if err := rows.Scan(g.fields()...); err != nil {
				serverError(w, "hatalar listelenemedi", err)
				return
			}
			groups = append(groups, g)
		}
		if err := rows.Err(); err != nil {
			serverError(w, "hatalar listelenemedi", err)
			return
		}
		writeJSON(w, http.StatusOK, groups)
	}
}

func handleGetError(store *eventStore) http.HandlerFunc {
	type occurrence struct {
		EventID   int64     `json:"event_id"`
		Message   string    `json:"message"`
		TraceID   string    `json:"trace_id"`
		Timestamp time.Time `json:"timestamp"`
	}
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(w, r)
		if !ok {
			return
		}

		var resp struct {
			ErrorGroup
			Stack  string       `json:"stack"`
			Recent []occurrence `json:"recent"`
		}
		err := store.pool.QueryRow(r.Context(),
			`SELECT `+errorGroupColumns+`, last_stack FROM error_groups WHERE id = $1`, id,
		).Scan(append(resp.fields(), &resp.Stack)...)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "hata grubu bulunamadı")
			return
		}
		if err != nil {
			serverError(w, "hata okunamadı", err)
			return
		}

		rows, err := store.pool.Query(r.Context(), `
			SELECT id, error_message, trace_id, occurred_at FROM events
			WHERE error_group_id = $1 ORDER BY occurred_at DESC LIMIT 10`, id)
		if err != nil {
			serverError(w, "hata örnekleri okunamadı", err)
			return
		}
		defer rows.Close()
		resp.Recent = []occurrence{}
		for rows.Next() {
			var o occurrence
			if err := rows.Scan(&o.EventID, &o.Message, &o.TraceID, &o.Timestamp); err != nil {
				serverError(w, "hata örnekleri okunamadı", err)
				return
			}
			resp.Recent = append(resp.Recent, o)
		}
		if err := rows.Err(); err != nil {
			serverError(w, "hata örnekleri okunamadı", err)
			return
		}
		writeJSON(w, http.StatusOK, resp)
	}
}

func handleUpdateError(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(w, r)
		if !ok {
			return
		}
		var body struct {
			Status string `json:"status"`
		}
		if !decodeJSON(w, r, 1<<10, &body) {
			return
		}
		if body.Status != "open" && body.Status != "resolved" {
			writeError(w, http.StatusUnprocessableEntity, "status open veya resolved olmalı")
			return
		}

		var g ErrorGroup
		err := store.pool.QueryRow(r.Context(), `
			UPDATE error_groups SET resolved_at = CASE WHEN $2 THEN now() END
			WHERE id = $1 RETURNING `+errorGroupColumns, id, body.Status == "resolved",
		).Scan(g.fields()...)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "hata grubu bulunamadı")
			return
		}
		if err != nil {
			serverError(w, "hata güncellenemedi", err)
			return
		}
		writeJSON(w, http.StatusOK, g)
	}
}

func pathID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "id bir sayı olmalı")
		return 0, false
	}
	return id, true
}
