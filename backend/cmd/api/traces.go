package main

import (
	"compress/gzip"
	"context"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	collectorpb "go.opentelemetry.io/proto/otlp/collector/trace/v1"
	commonpb "go.opentelemetry.io/proto/otlp/common/v1"
	tracepb "go.opentelemetry.io/proto/otlp/trace/v1"
	"google.golang.org/protobuf/proto"
)

const maxTracePayload = 8 << 20

type Span struct {
	TraceID       string          `json:"trace_id"`
	SpanID        string          `json:"span_id"`
	ParentSpanID  string          `json:"parent_span_id"`
	Service       string          `json:"service"`
	Name          string          `json:"name"`
	Kind          string          `json:"kind"`
	StartTime     time.Time       `json:"start_time"`
	DurationMs    float64         `json:"duration_ms"`
	IsError       bool            `json:"is_error"`
	StatusMessage string          `json:"status_message"`
	QueryText     string          `json:"query_text"`
	Attributes    json.RawMessage `json:"attributes"`
}

type TraceSummary struct {
	TraceID    string    `json:"trace_id"`
	Service    string    `json:"service"`
	Name       string    `json:"name"`
	StartTime  time.Time `json:"start_time"`
	DurationMs float64   `json:"duration_ms"`
	SpanCount  int64     `json:"span_count"`
	Services   int64     `json:"services"`
	HasError   bool      `json:"has_error"`
}

type QueryStats struct {
	Service  string  `json:"service"`
	Query    string  `json:"query"`
	Total    int64   `json:"total"`
	Errors   int64   `json:"errors"`
	AvgMs    float64 `json:"avg_ms"`
	P95Ms    float64 `json:"p95_ms"`
	MaxMs    float64 `json:"max_ms"`
	SlowestT string  `json:"slowest_trace_id"`
}

func attributeValue(v *commonpb.AnyValue) any {
	switch t := v.GetValue().(type) {
	case *commonpb.AnyValue_StringValue:
		return cleanText(t.StringValue, 4000)
	case *commonpb.AnyValue_BoolValue:
		return t.BoolValue
	case *commonpb.AnyValue_IntValue:
		return t.IntValue
	case *commonpb.AnyValue_DoubleValue:
		if math.IsNaN(t.DoubleValue) || math.IsInf(t.DoubleValue, 0) {
			return strconv.FormatFloat(t.DoubleValue, 'g', -1, 64)
		}
		return t.DoubleValue
	case *commonpb.AnyValue_ArrayValue:
		out := []any{}
		for _, item := range t.ArrayValue.GetValues() {
			out = append(out, attributeValue(item))
		}
		return out
	case *commonpb.AnyValue_KvlistValue:
		return attributeMap(t.KvlistValue.GetValues())
	}
	return nil
}

func attributeMap(kvs []*commonpb.KeyValue) map[string]any {
	out := make(map[string]any, len(kvs))
	for _, kv := range kvs {
		out[kv.GetKey()] = attributeValue(kv.GetValue())
	}
	return out
}

func firstString(attrs map[string]any, keys ...string) string {
	for _, k := range keys {
		if s, ok := attrs[k].(string); ok && s != "" {
			return s
		}
	}
	return ""
}

func convertSpans(req *collectorpb.ExportTraceServiceRequest) (spans []Span, rejected int64) {
	for _, rs := range req.GetResourceSpans() {
		service := firstString(attributeMap(rs.GetResource().GetAttributes()), "service.name")
		if service == "" {
			service = "unknown_service"
		}
		for _, ss := range rs.GetScopeSpans() {
			for _, sp := range ss.GetSpans() {
				if len(sp.GetTraceId()) != 16 || len(sp.GetSpanId()) != 8 || sp.GetStartTimeUnixNano() == 0 ||
					sp.GetStartTimeUnixNano() > math.MaxInt64 || sp.GetEndTimeUnixNano() > math.MaxInt64 {
					rejected++
					continue
				}
				attrs := attributeMap(sp.GetAttributes())
				start := int64(sp.GetStartTimeUnixNano())
				spans = append(spans, Span{
					TraceID:       hex.EncodeToString(sp.GetTraceId()),
					SpanID:        hex.EncodeToString(sp.GetSpanId()),
					ParentSpanID:  hex.EncodeToString(sp.GetParentSpanId()),
					Service:       cleanText(service, 200),
					Name:          cleanText(sp.GetName(), 500),
					Kind:          strings.ToLower(strings.TrimPrefix(sp.GetKind().String(), "SPAN_KIND_")),
					StartTime:     time.Unix(0, start).UTC(),
					DurationMs:    math.Max(0, float64(int64(sp.GetEndTimeUnixNano())-start)/1e6),
					IsError:       sp.GetStatus().GetCode() == tracepb.Status_STATUS_CODE_ERROR,
					StatusMessage: cleanText(sp.GetStatus().GetMessage(), maxMessageLen),
					QueryText:     firstString(attrs, "db.query.text", "db.statement"),
					Attributes:    encodeAttributes(attrs),
				})
			}
		}
	}
	return spans, rejected
}

func (s *eventStore) addSpans(ctx context.Context, spans []Span) error {
	if len(spans) == 0 {
		return nil
	}
	batch := &pgx.Batch{}
	for _, sp := range spans {
		batch.Queue(`
			INSERT INTO spans (trace_id, span_id, parent_span_id, service, name, kind, start_time,
			                   duration_ms, is_error, status_message, query_text, attributes)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
			ON CONFLICT DO NOTHING`,
			sp.TraceID, sp.SpanID, sp.ParentSpanID, sp.Service, sp.Name, sp.Kind, sp.StartTime,
			sp.DurationMs, sp.IsError, sp.StatusMessage, sp.QueryText, sp.Attributes)
	}
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		return tx.SendBatch(ctx, batch).Close()
	})
}

func handleOTLPTraces(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if mediaType != "application/x-protobuf" {
			writeError(w, http.StatusUnsupportedMediaType, "only OTLP application/x-protobuf is supported")
			return
		}
		var body io.Reader = http.MaxBytesReader(w, r.Body, maxTracePayload)
		if r.Header.Get("Content-Encoding") == "gzip" {
			gz, err := gzip.NewReader(body)
			if err != nil {
				writeError(w, http.StatusBadRequest, "could not decompress gzip")
				return
			}
			defer gz.Close()
			body = gz
		}
		raw, err := io.ReadAll(io.LimitReader(body, maxTracePayload+1))
		if err != nil {
			writeError(w, http.StatusBadRequest, "could not read request")
			return
		}
		if len(raw) > maxTracePayload {
			writeError(w, http.StatusRequestEntityTooLarge, "request too large")
			return
		}
		var req collectorpb.ExportTraceServiceRequest
		if err := proto.Unmarshal(raw, &req); err != nil {
			writeError(w, http.StatusBadRequest, "invalid OTLP data")
			return
		}

		spans, rejected := convertSpans(&req)
		if err := store.addSpans(r.Context(), spans); err != nil {
			serverError(w, "could not save trace", err)
			return
		}
		ingested.WithLabelValues("span").Add(float64(len(spans)))

		resp := &collectorpb.ExportTraceServiceResponse{}
		if rejected > 0 {
			resp.PartialSuccess = &collectorpb.ExportTracePartialSuccess{
				RejectedSpans: rejected, ErrorMessage: "invalid ID or timestamp",
			}
		}
		out, err := proto.Marshal(resp)
		if err != nil {
			serverError(w, "could not build response", err)
			return
		}
		w.Header().Set("Content-Type", "application/x-protobuf")
		w.Write(out)
	}
}

func handleListTraces(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		window, ok := parseWindow(w, r)
		if !ok {
			return
		}
		limit, ok := parseLimit(w, r, 50, 200)
		if !ok {
			return
		}
		q := r.URL.Query()
		minMs := 0.0
		if s := q.Get("min_ms"); s != "" {
			v, err := strconv.ParseFloat(s, 64)
			if err != nil || v < 0 || math.IsNaN(v) {
				writeError(w, http.StatusBadRequest, "invalid min_ms")
				return
			}
			minMs = v
		}
		order := "r.start_time DESC"
		if q.Get("sort") == "duration" {
			order = "r.duration_ms DESC"
		}
		rows, err := store.pool.Query(r.Context(), `
			SELECT r.trace_id, r.service, r.name, r.start_time, r.duration_ms, t.spans, t.services, t.has_error
			FROM spans r
			CROSS JOIN LATERAL (
			    SELECT count(*) AS spans, count(DISTINCT service) AS services, bool_or(is_error) AS has_error
			    FROM spans WHERE trace_id = r.trace_id
			) t
			WHERE r.parent_span_id = '' AND r.start_time >= $1
			  AND ($2 = '' OR r.service = $2)
			  AND r.duration_ms >= $3
			  AND (NOT $4 OR t.has_error)
			ORDER BY `+order+` LIMIT $5`,
			time.Now().Add(-window), q.Get("service"), minMs, q.Get("errors") == "true", limit)
		if err != nil {
			serverError(w, "could not list traces", err)
			return
		}
		traces, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (TraceSummary, error) {
			var t TraceSummary
			err := row.Scan(&t.TraceID, &t.Service, &t.Name, &t.StartTime, &t.DurationMs,
				&t.SpanCount, &t.Services, &t.HasError)
			return t, err
		})
		if err != nil {
			serverError(w, "could not list traces", err)
			return
		}
		writeJSON(w, http.StatusOK, traces)
	}
}

func handleGetTrace(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := validTraceID(r.PathValue("id"))
		if id == "" {
			writeError(w, http.StatusBadRequest, "invalid trace ID")
			return
		}
		rows, err := store.pool.Query(r.Context(), `
			SELECT trace_id, span_id, parent_span_id, service, name, kind, start_time, duration_ms,
			       is_error, status_message, query_text, attributes
			FROM spans WHERE trace_id = $1 ORDER BY start_time, span_id LIMIT 2000`, id)
		if err != nil {
			serverError(w, "could not read trace", err)
			return
		}
		spans, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Span, error) {
			var s Span
			err := row.Scan(&s.TraceID, &s.SpanID, &s.ParentSpanID, &s.Service, &s.Name, &s.Kind, &s.StartTime,
				&s.DurationMs, &s.IsError, &s.StatusMessage, &s.QueryText, &s.Attributes)
			return s, err
		})
		if err != nil {
			serverError(w, "could not read trace", err)
			return
		}
		if len(spans) == 0 {
			writeError(w, http.StatusNotFound, "trace not found")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"trace_id": id, "spans": spans})
	}
}

func handleListQueries(store *eventStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		window, ok := parseWindow(w, r)
		if !ok {
			return
		}
		rows, err := store.pool.Query(r.Context(), `
			SELECT service, query_text, count(*), count(*) FILTER (WHERE is_error), avg(duration_ms),
			       percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms), max(duration_ms),
			       (array_agg(trace_id ORDER BY duration_ms DESC))[1]
			FROM spans
			WHERE query_text <> '' AND start_time >= $1 AND ($2 = '' OR service = $2)
			GROUP BY service, query_text
			ORDER BY 6 DESC LIMIT 50`, time.Now().Add(-window), r.URL.Query().Get("service"))
		if err != nil {
			serverError(w, "could not list queries", err)
			return
		}
		queries, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (QueryStats, error) {
			var q QueryStats
			err := row.Scan(&q.Service, &q.Query, &q.Total, &q.Errors, &q.AvgMs, &q.P95Ms, &q.MaxMs, &q.SlowestT)
			q.AvgMs, q.P95Ms, q.MaxMs = round1(q.AvgMs), round1(q.P95Ms), round1(q.MaxMs)
			return q, err
		})
		if err != nil {
			serverError(w, "could not list queries", err)
			return
		}
		writeJSON(w, http.StatusOK, queries)
	}
}
