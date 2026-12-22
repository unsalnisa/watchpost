package main

import (
	"context"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

type Summary struct {
	Total     int64    `json:"total"`
	Errors    int64    `json:"errors"`
	ErrorRate float64  `json:"error_rate"`
	P95Ms     *float64 `json:"p95_ms"`
	P99Ms     *float64 `json:"p99_ms"`
}

type Point struct {
	Time      time.Time `json:"time"`
	Total     int64     `json:"total"`
	Errors    int64     `json:"errors"`
	ErrorRate float64   `json:"error_rate"`
	P50Ms     *float64  `json:"p50_ms"`
	P95Ms     *float64  `json:"p95_ms"`
}

func roundPtr(v *float64) *float64 {
	if v == nil {
		return nil
	}
	r := round1(*v)
	return &r
}

func errorRate(errors, total int64) float64 {
	if total == 0 {
		return 0
	}
	return round1(float64(errors) / float64(total) * 100)
}

func bucketFor(window time.Duration) time.Duration {
	for _, b := range []time.Duration{
		10 * time.Second, 30 * time.Second, time.Minute, 5 * time.Minute,
		15 * time.Minute, 30 * time.Minute, time.Hour,
	} {
		if window/b <= 90 {
			return b
		}
	}
	return 2 * time.Hour
}

func (s *eventStore) summary(ctx context.Context, service, endpoint string, from, to time.Time) (Summary, error) {
	var sum Summary
	err := s.pool.QueryRow(ctx, `
		SELECT count(*), count(*) FILTER (WHERE status_code >= 500),
		       percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms),
		       percentile_cont(0.99) WITHIN GROUP (ORDER BY duration_ms)
		FROM events
		WHERE occurred_at >= $1 AND occurred_at < $2
		  AND ($3 = '' OR service = $3) AND ($4 = '' OR endpoint = $4)`,
		from, to, service, endpoint,
	).Scan(&sum.Total, &sum.Errors, &sum.P95Ms, &sum.P99Ms)
	sum.ErrorRate = errorRate(sum.Errors, sum.Total)
	sum.P95Ms, sum.P99Ms = roundPtr(sum.P95Ms), roundPtr(sum.P99Ms)
	return sum, err
}

func handleOverview(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		window, ok := parseWindow(w, r)
		if !ok {
			return
		}
		service := r.URL.Query().Get("service")
		now := time.Now()
		var resp struct {
			Current      Summary `json:"current"`
			Previous     Summary `json:"previous"`
			OpenErrors   int64   `json:"open_errors"`
			FiringAlerts int64   `json:"firing_alerts"`
		}
		var err error
		if resp.Current, err = store.summary(r.Context(), service, "", now.Add(-window), now); err != nil {
			serverError(w, "could not calculate overview", err)
			return
		}
		if resp.Previous, err = store.summary(r.Context(), service, "", now.Add(-2*window), now.Add(-window)); err != nil {
			serverError(w, "could not calculate overview", err)
			return
		}
		err = store.pool.QueryRow(r.Context(), `
			SELECT (SELECT count(*) FROM error_groups WHERE resolved_at IS NULL AND ($1 = '' OR service = $1)),
			       (SELECT count(*) FROM alert_incidents i JOIN alert_rules a ON a.id = i.rule_id
			        WHERE i.resolved_at IS NULL AND ($1 = '' OR a.service = $1))`, service,
		).Scan(&resp.OpenErrors, &resp.FiringAlerts)
		if err != nil {
			serverError(w, "could not calculate overview", err)
			return
		}
		writeJSON(w, http.StatusOK, resp)
	}
}

func handleTimeseries(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		window, ok := parseWindow(w, r)
		if !ok {
			return
		}
		q := r.URL.Query()
		bucket := bucketFor(window)
		end := time.Now().UTC().Truncate(bucket)
		start := end.Add(-window).Truncate(bucket)

		rows, err := store.pool.Query(r.Context(), `
			SELECT date_bin($1::interval, occurred_at, $2), count(*), count(*) FILTER (WHERE status_code >= 500),
			       percentile_cont(0.50) WITHIN GROUP (ORDER BY duration_ms),
			       percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)
			FROM events
			WHERE occurred_at >= $2 AND occurred_at < $3
			  AND ($4 = '' OR service = $4) AND ($5 = '' OR endpoint = $5)
			GROUP BY 1`, bucket, start, end.Add(bucket), q.Get("service"), q.Get("endpoint"))
		if err != nil {
			serverError(w, "could not read chart data", err)
			return
		}
		found, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Point, error) {
			var p Point
			err := row.Scan(&p.Time, &p.Total, &p.Errors, &p.P50Ms, &p.P95Ms)
			p.ErrorRate = errorRate(p.Errors, p.Total)
			p.P50Ms, p.P95Ms = roundPtr(p.P50Ms), roundPtr(p.P95Ms)
			return p, err
		})
		if err != nil {
			serverError(w, "could not read chart data", err)
			return
		}
		byTime := make(map[int64]Point, len(found))
		for _, p := range found {
			byTime[p.Time.Unix()] = p
		}
		points := []Point{}
		for t := start; !t.After(end); t = t.Add(bucket) {
			p := byTime[t.Unix()]
			p.Time = t
			points = append(points, p)
		}
		writeJSON(w, http.StatusOK, map[string]any{"bucket_seconds": int(bucket.Seconds()), "points": points})
	}
}

func handleListServices(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rows, err := store.pool.Query(r.Context(), `
			SELECT service FROM events WHERE occurred_at >= $1
			UNION SELECT service FROM logs WHERE occurred_at >= $1
			UNION SELECT service FROM spans WHERE start_time >= $1
			ORDER BY 1`, time.Now().Add(-maxWindow))
		if err != nil {
			serverError(w, "could not list services", err)
			return
		}
		services, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			serverError(w, "could not list services", err)
			return
		}
		writeJSON(w, http.StatusOK, services)
	}
}
