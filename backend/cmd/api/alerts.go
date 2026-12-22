package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"net/http"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5"
)

const alertLockID = 7_270_001

type AlertRule struct {
	ID            int64     `json:"id"`
	Name          string    `json:"name"`
	Service       string    `json:"service"`
	Endpoint      string    `json:"endpoint"`
	Metric        string    `json:"metric"`
	Operator      string    `json:"operator"`
	Threshold     float64   `json:"threshold"`
	WindowSeconds int       `json:"window_seconds"`
	MinRequests   int       `json:"min_requests"`
	Enabled       bool      `json:"enabled"`
	HasWebhook    bool      `json:"has_webhook"`
	Firing        bool      `json:"firing"`
	CreatedAt     time.Time `json:"created_at"`

	webhookURL string
}

type Incident struct {
	ID          int64      `json:"id"`
	RuleID      int64      `json:"rule_id"`
	RuleName    string     `json:"rule_name"`
	Service     string     `json:"service"`
	Endpoint    string     `json:"endpoint"`
	Metric      string     `json:"metric"`
	Operator    string     `json:"operator"`
	Threshold   float64    `json:"threshold"`
	Value       float64    `json:"value"`
	StartedAt   time.Time  `json:"started_at"`
	ResolvedAt  *time.Time `json:"resolved_at"`
	NotifyError string     `json:"notify_error"`
}

type notification struct {
	incidentID int64
	rule       AlertRule
	value      float64
	firing     bool
}

const alertRuleColumns = `r.id, r.name, r.service, r.endpoint, r.metric, r.operator, r.threshold,
	r.window_seconds, r.min_requests, r.enabled, r.webhook_url, r.created_at,
	EXISTS (SELECT 1 FROM alert_incidents i WHERE i.rule_id = r.id AND i.resolved_at IS NULL)`

func scanAlertRule(row pgx.CollectableRow) (AlertRule, error) {
	var a AlertRule
	err := row.Scan(&a.ID, &a.Name, &a.Service, &a.Endpoint, &a.Metric, &a.Operator, &a.Threshold,
		&a.WindowSeconds, &a.MinRequests, &a.Enabled, &a.webhookURL, &a.CreatedAt, &a.Firing)
	a.HasWebhook = a.webhookURL != ""
	return a, err
}

func (a AlertRule) breached(s Summary) (float64, bool) {
	var value float64
	switch a.Metric {
	case "request_count":
		value = float64(s.Total)
	case "error_rate":
		value = s.ErrorRate
	case "p95_ms":
		if s.P95Ms != nil {
			value = *s.P95Ms
		}
	case "p99_ms":
		if s.P99Ms != nil {
			value = *s.P99Ms
		}
	}
	if a.Metric != "request_count" && (s.Total == 0 || s.Total < int64(a.MinRequests)) {
		return value, false
	}
	if a.Operator == "lt" {
		return value, value < a.Threshold
	}
	return value, value > a.Threshold
}

func (n notification) text() string {
	units := map[string]string{"error_rate": "%", "p95_ms": " ms", "p99_ms": " ms", "request_count": " requests"}
	names := map[string]string{"error_rate": "error rate", "p95_ms": "p95", "p99_ms": "p99", "request_count": "request count"}
	state := "✅ Resolved"
	if n.firing {
		state = "🚨 Firing"
	}
	return fmt.Sprintf("%s: %s (%s%s) %s = %g%s, threshold %g%s", state, n.rule.Name, n.rule.Service, n.rule.Endpoint,
		names[n.rule.Metric], n.value, units[n.rule.Metric], n.rule.Threshold, units[n.rule.Metric])
}

func (s *eventStore) evaluateAlerts(ctx context.Context) ([]notification, error) {
	var pending []notification
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var locked bool
		if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock($1)`, alertLockID).Scan(&locked); err != nil {
			return err
		}
		if !locked {
			return nil
		}
		rows, err := tx.Query(ctx, `SELECT `+alertRuleColumns+` FROM alert_rules r WHERE r.enabled ORDER BY r.id`)
		if err != nil {
			return err
		}
		rules, err := pgx.CollectRows(rows, scanAlertRule)
		if err != nil {
			return err
		}
		now := time.Now()
		for _, rule := range rules {
			from := now.Add(-time.Duration(rule.WindowSeconds) * time.Second)
			if rule.Metric == "request_count" && rule.Operator == "lt" && rule.CreatedAt.After(from) {
				continue
			}
			sum, err := s.summary(ctx, rule.Service, rule.Endpoint, from, now)
			if err != nil {
				return err
			}
			value, breached := rule.breached(sum)
			if breached == rule.Firing {
				continue
			}
			var id int64
			if breached {
				err = tx.QueryRow(ctx, `INSERT INTO alert_incidents (rule_id, value) VALUES ($1, $2) RETURNING id`,
					rule.ID, value).Scan(&id)
			} else {
				err = tx.QueryRow(ctx, `UPDATE alert_incidents SET resolved_at = now()
					WHERE rule_id = $1 AND resolved_at IS NULL RETURNING id`, rule.ID).Scan(&id)
			}
			if err != nil {
				return err
			}
			pending = append(pending, notification{id, rule, value, breached})
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return pending, nil
}

func (s *eventStore) notify(ctx context.Context, client *http.Client, n notification) {
	log.Print(n.text())
	if n.rule.webhookURL == "" {
		return
	}
	status := "resolved"
	if n.firing {
		status = "firing"
	}
	body, err := json.Marshal(map[string]any{
		"text": n.text(), "status": status, "rule": n.rule.Name, "service": n.rule.Service,
		"endpoint": n.rule.Endpoint, "metric": n.rule.Metric, "value": n.value, "threshold": n.rule.Threshold,
	})
	if err != nil {
		log.Printf("could not build notification: %v", err)
		return
	}
	message := ""
	if err := postWebhook(ctx, client, n.rule.webhookURL, body); err != nil {
		message = err.Error()
		log.Printf("could not send notification (rule %d): %s", n.rule.ID, message)
	}
	if _, err := s.pool.Exec(ctx, `UPDATE alert_incidents SET notify_error = $2 WHERE id = $1`,
		n.incidentID, message); err != nil {
		log.Printf("could not record notification result: %v", err)
	}
}

func postWebhook(ctx context.Context, client *http.Client, target string, body []byte) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(body))
	if err != nil {
		return errors.New("invalid webhook URL")
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			err = urlErr.Err
		}
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("webhook returned %d", resp.StatusCode)
	}
	return nil
}

func (s *eventStore) runAlerts(ctx context.Context, interval time.Duration) {
	client := &http.Client{Timeout: 5 * time.Second}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		pending, err := s.evaluateAlerts(ctx)
		if err != nil && ctx.Err() == nil {
			log.Printf("could not evaluate alerts: %v", err)
		}
		for _, n := range pending {
			s.notify(ctx, client, n)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func handleListAlertRules(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := store.pool.Query(r.Context(), `SELECT `+alertRuleColumns+` FROM alert_rules r ORDER BY r.id`)
		if err != nil {
			serverError(w, "could not list rules", err)
			return
		}
		rules, err := pgx.CollectRows(rows, scanAlertRule)
		if err != nil {
			serverError(w, "could not list rules", err)
			return
		}
		writeJSON(w, http.StatusOK, rules)
	}
}

type alertRuleInput struct {
	Name          string  `json:"name"`
	Service       string  `json:"service"`
	Endpoint      string  `json:"endpoint"`
	Metric        string  `json:"metric"`
	Operator      string  `json:"operator"`
	Threshold     float64 `json:"threshold"`
	WindowSeconds int     `json:"window_seconds"`
	MinRequests   *int    `json:"min_requests"`
	WebhookURL    string  `json:"webhook_url"`
}

func (in *alertRuleInput) validate() error {
	if in.Operator == "" {
		in.Operator = "gt"
	}
	if in.WindowSeconds == 0 {
		in.WindowSeconds = 300
	}
	if in.MinRequests == nil {
		n := 10
		in.MinRequests = &n
	}
	switch {
	case in.Name == "" || len(in.Name) > 200:
		return errors.New("name is required (at most 200 characters)")
	case in.Service == "":
		return errors.New("service is required")
	case in.Metric != "error_rate" && in.Metric != "p95_ms" && in.Metric != "p99_ms" && in.Metric != "request_count":
		return errors.New("metric must be error_rate, p95_ms, p99_ms, or request_count")
	case in.Operator != "gt" && in.Operator != "lt":
		return errors.New("operator must be gt or lt")
	case in.Threshold < 0 || math.IsInf(in.Threshold, 0):
		return errors.New("threshold must not be negative")
	case in.WindowSeconds < 60 || in.WindowSeconds > 86400:
		return errors.New("window_seconds must be between 60 and 86400")
	case *in.MinRequests < 0 || *in.MinRequests > math.MaxInt32:
		return errors.New("invalid min_requests")
	}
	if in.WebhookURL != "" {
		u, err := url.Parse(in.WebhookURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return errors.New("webhook_url must be an http or https URL")
		}
	}
	return nil
}

func (s *eventStore) alertRule(ctx context.Context, id int64) (AlertRule, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+alertRuleColumns+` FROM alert_rules r WHERE r.id = $1`, id)
	if err != nil {
		return AlertRule{}, err
	}
	return pgx.CollectOneRow(rows, scanAlertRule)
}

func handleCreateAlertRule(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in alertRuleInput
		if !decodeJSON(w, r, 1<<16, &in) {
			return
		}
		if err := in.validate(); err != nil {
			writeError(w, http.StatusUnprocessableEntity, err.Error())
			return
		}
		var id int64
		err := store.pool.QueryRow(r.Context(), `
			INSERT INTO alert_rules (name, service, endpoint, metric, operator, threshold,
			                         window_seconds, min_requests, webhook_url)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
			in.Name, in.Service, in.Endpoint, in.Metric, in.Operator, in.Threshold,
			in.WindowSeconds, *in.MinRequests, in.WebhookURL).Scan(&id)
		if err != nil {
			serverError(w, "could not create rule", err)
			return
		}
		rule, err := store.alertRule(r.Context(), id)
		if err != nil {
			serverError(w, "could not read rule", err)
			return
		}
		writeJSON(w, http.StatusCreated, rule)
	}
}

func handleUpdateAlertRule(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(w, r)
		if !ok {
			return
		}
		var in struct {
			Enabled *bool `json:"enabled"`
		}
		if !decodeJSON(w, r, 1<<10, &in) {
			return
		}
		if in.Enabled == nil {
			writeError(w, http.StatusUnprocessableEntity, "enabled is required")
			return
		}
		err := pgx.BeginFunc(r.Context(), store.pool, func(tx pgx.Tx) error {
			if _, err := tx.Exec(r.Context(), `UPDATE alert_rules SET enabled = $2 WHERE id = $1`, id, *in.Enabled); err != nil {
				return err
			}
			if *in.Enabled {
				return nil
			}
			_, err := tx.Exec(r.Context(), `UPDATE alert_incidents SET resolved_at = now()
				WHERE rule_id = $1 AND resolved_at IS NULL`, id)
			return err
		})
		if err != nil {
			serverError(w, "could not update rule", err)
			return
		}
		rule, err := store.alertRule(r.Context(), id)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "rule not found")
			return
		}
		if err != nil {
			serverError(w, "could not read rule", err)
			return
		}
		writeJSON(w, http.StatusOK, rule)
	}
}

func handleDeleteAlertRule(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(w, r)
		if !ok {
			return
		}
		tag, err := store.pool.Exec(r.Context(), `DELETE FROM alert_rules WHERE id = $1`, id)
		if err != nil {
			serverError(w, "could not delete rule", err)
			return
		}
		if tag.RowsAffected() == 0 {
			writeError(w, http.StatusNotFound, "rule not found")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func handleListIncidents(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := store.pool.Query(r.Context(), `
			SELECT i.id, i.rule_id, a.name, a.service, a.endpoint, a.metric, a.operator, a.threshold,
			       i.value, i.started_at, i.resolved_at, i.notify_error
			FROM alert_incidents i JOIN alert_rules a ON a.id = i.rule_id
			ORDER BY (i.resolved_at IS NULL) DESC, i.started_at DESC LIMIT 50`)
		if err != nil {
			serverError(w, "could not list incidents", err)
			return
		}
		incidents, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Incident, error) {
			var i Incident
			err := row.Scan(&i.ID, &i.RuleID, &i.RuleName, &i.Service, &i.Endpoint, &i.Metric, &i.Operator,
				&i.Threshold, &i.Value, &i.StartedAt, &i.ResolvedAt, &i.NotifyError)
			return i, err
		})
		if err != nil {
			serverError(w, "could not list incidents", err)
			return
		}
		writeJSON(w, http.StatusOK, incidents)
	}
}
