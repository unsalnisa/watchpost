package main

import (
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
)

var (
	requestDuration = promauto.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "watchpost_http_request_duration_seconds",
		Help:    "API isteklerinin süresi.",
		Buckets: prometheus.DefBuckets,
	}, []string{"method", "route", "status"})

	ingested = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "watchpost_ingested_total",
		Help: "Kabul edilen telemetri kayıtları.",
	}, []string{"kind"})

	cacheResults = promauto.NewCounterVec(prometheus.CounterOpts{
		Name: "watchpost_cache_requests_total",
		Help: "Önbellek sonuçları.",
	}, []string{"result"})
)

func registerPoolMetrics(pool *pgxpool.Pool) {
	promauto.NewGaugeFunc(prometheus.GaugeOpts{
		Name: "watchpost_db_connections_in_use",
		Help: "Kullanımdaki veritabanı bağlantıları.",
	}, func() float64 { return float64(pool.Stat().AcquiredConns()) })
	promauto.NewGaugeFunc(prometheus.GaugeOpts{
		Name: "watchpost_db_connections_max",
		Help: "En fazla veritabanı bağlantısı.",
	}, func() float64 { return float64(pool.Stat().MaxConns()) })
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (s *statusWriter) WriteHeader(code int) {
	if s.status == 0 {
		s.status = code
	}
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusWriter) Unwrap() http.ResponseWriter { return s.ResponseWriter }

func observe(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		if sw.status == 0 {
			sw.status = http.StatusOK
		}
		elapsed := time.Since(start)

		route := "unmatched"
		if _, path, ok := strings.Cut(r.Pattern, " "); ok {
			route = path
		}
		method := r.Method
		if route == "unmatched" {
			method = "other"
		}
		requestDuration.WithLabelValues(method, route, strconv.Itoa(sw.status)).Observe(elapsed.Seconds())
		if sw.status >= 500 || elapsed > time.Second {
			log.Printf("%s %s %d %v", r.Method, r.URL.Path, sw.status, elapsed)
		}
	})
}
