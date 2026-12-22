package main

import (
	"context"
	"log"
	"math"
	"net/http"
	"time"
)

type EndpointStats struct {
	Service   string  `json:"service"`
	Endpoint  string  `json:"endpoint"`
	Total     int64   `json:"total"`
	Errors    int64   `json:"errors"`
	ErrorRate float64 `json:"error_rate"`

	AvgMs float64 `json:"avg_ms"`
	P50Ms float64 `json:"p50_ms"`
	P95Ms float64 `json:"p95_ms"`
	P99Ms float64 `json:"p99_ms"`
}

func (s *eventStore) stats(ctx context.Context, service string, since time.Time) ([]EndpointStats, error) {
	query := `
		SELECT service, endpoint,
		       count(*)                                               AS total,
		       count(*) FILTER (WHERE status_code >= 500)             AS errors,
		       avg(duration_ms)                                       AS avg_ms,
		       percentile_cont(0.50) WITHIN GROUP (ORDER BY duration_ms) AS p50,
		       percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95,
		       percentile_cont(0.99) WITHIN GROUP (ORDER BY duration_ms) AS p99
		FROM events
		WHERE occurred_at >= $1`
	args := []any{since}
	if service != "" {
		args = append(args, service)
		query += ` AND service = $2`
	}
	query += ` GROUP BY service, endpoint ORDER BY total DESC`

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := []EndpointStats{}
	for rows.Next() {
		var st EndpointStats
		if err := rows.Scan(&st.Service, &st.Endpoint, &st.Total, &st.Errors,
			&st.AvgMs, &st.P50Ms, &st.P95Ms, &st.P99Ms); err != nil {
			return nil, err
		}
		st.ErrorRate = round1(float64(st.Errors) / float64(st.Total) * 100)
		st.AvgMs, st.P50Ms = round1(st.AvgMs), round1(st.P50Ms)
		st.P95Ms, st.P99Ms = round1(st.P95Ms), round1(st.P99Ms)
		result = append(result, st)
	}
	return result, rows.Err()
}

func handleStats(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()

		window := time.Hour
		if s := q.Get("window"); s != "" {
			d, err := time.ParseDuration(s)
			if err != nil || d <= 0 || d > 7*24*time.Hour {
				writeError(w, http.StatusBadRequest, "window geçersiz: ör. 15m, 1h, 24h (en fazla 168h)")
				return
			}
			window = d
		}

		stats, err := store.stats(r.Context(), q.Get("service"), time.Now().Add(-window))
		if err != nil {
			log.Printf("istatistik hesaplanamadı: %v", err)
			writeError(w, http.StatusInternalServerError, "istatistik hesaplanamadı")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"window":    window.String(),
			"endpoints": stats,
		})
	}
}

func round1(x float64) float64 { return math.Round(x*10) / 10 }
