package main

import (
	"math"
	"testing"
	"time"

	collectorpb "go.opentelemetry.io/proto/otlp/collector/trace/v1"
	commonpb "go.opentelemetry.io/proto/otlp/common/v1"
	resourcepb "go.opentelemetry.io/proto/otlp/resource/v1"
	tracepb "go.opentelemetry.io/proto/otlp/trace/v1"
)

func stringAttr(k, v string) *commonpb.KeyValue {
	return &commonpb.KeyValue{Key: k, Value: &commonpb.AnyValue{Value: &commonpb.AnyValue_StringValue{StringValue: v}}}
}

func TestAlertBreached(t *testing.T) {
	p95 := 800.0
	sum := Summary{Total: 100, Errors: 20, ErrorRate: 20, P95Ms: &p95}
	tests := []struct {
		name string
		rule AlertRule
		sum  Summary
		want bool
	}{
		{"error rate over threshold", AlertRule{Metric: "error_rate", Operator: "gt", Threshold: 5}, sum, true},
		{"equal to threshold does not fire", AlertRule{Metric: "error_rate", Operator: "gt", Threshold: 20}, sum, false},
		{"p95 over threshold", AlertRule{Metric: "p95_ms", Operator: "gt", Threshold: 500}, sum, true},
		{"too few requests", AlertRule{Metric: "error_rate", Operator: "gt", Threshold: 5, MinRequests: 101}, sum, false},
		{"lt does not fire without data", AlertRule{Metric: "p95_ms", Operator: "lt", Threshold: 5}, Summary{}, false},
		{"trafik kesildi", AlertRule{Metric: "request_count", Operator: "lt", Threshold: 1, MinRequests: 10}, Summary{}, true},
	}
	for _, tt := range tests {
		if _, got := tt.rule.breached(tt.sum); got != tt.want {
			t.Errorf("%s: %v", tt.name, got)
		}
	}
}

func TestConvertSpans(t *testing.T) {
	start := uint64(time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC).UnixNano())
	id16, id8 := make([]byte, 16), make([]byte, 8)
	id16[0], id8[0] = 1, 2
	req := &collectorpb.ExportTraceServiceRequest{ResourceSpans: []*tracepb.ResourceSpans{{
		Resource: &resourcepb.Resource{Attributes: []*commonpb.KeyValue{stringAttr("service.name", "shop")}},
		ScopeSpans: []*tracepb.ScopeSpans{{Spans: []*tracepb.Span{
			{TraceId: id16, SpanId: id8, Name: "SELECT", Kind: tracepb.Span_SPAN_KIND_CLIENT,
				StartTimeUnixNano: start, EndTimeUnixNano: start + 1_500_000,
				Attributes: []*commonpb.KeyValue{stringAttr("db.query.text", "SELECT\x00 1"),
					{Key: "nan", Value: &commonpb.AnyValue{Value: &commonpb.AnyValue_DoubleValue{DoubleValue: math.NaN()}}}},
				Status: &tracepb.Status{Code: tracepb.Status_STATUS_CODE_ERROR}},
			{TraceId: []byte{1}, SpanId: id8, StartTimeUnixNano: start},
		}}},
	}}}
	spans, rejected := convertSpans(req)
	if len(spans) != 1 || rejected != 1 {
		t.Fatalf("%d spans, %d rejected", len(spans), rejected)
	}
	s := spans[0]
	if s.Service != "shop" || s.DurationMs != 1.5 || !s.IsError || s.Kind != "client" || s.QueryText != "SELECT 1" {
		t.Errorf("unexpected span: %+v", s)
	}
	if string(s.Attributes) == "{}" {
		t.Error("attributes lost because of NaN")
	}
}

func TestLogNormalize(t *testing.T) {
	l := LogEntry{Service: "a", Level: "ERROR", TraceID: "bozuk", Attributes: []byte(`{"k":"a\u0000b","n":[1,"\u0000"]}`)}
	if err := l.normalize(); err != nil {
		t.Fatal(err)
	}
	if l.Level != "error" || l.TraceID != "" || string(l.Attributes) != `{"k":"ab","n":[1,""]}` || l.Timestamp.IsZero() {
		t.Errorf("%+v %s", l, l.Attributes)
	}
	if (&LogEntry{Service: "a", Level: "fatal"}).normalize() == nil {
		t.Error("unknown level accepted")
	}
}

func TestBucketFor(t *testing.T) {
	for window, want := range map[time.Duration]time.Duration{
		15 * time.Minute: 10 * time.Second, time.Hour: time.Minute, 24 * time.Hour: 30 * time.Minute, maxWindow: 2 * time.Hour,
	} {
		if got := bucketFor(window); got != want {
			t.Errorf("%v -> %v, want %v", window, got, want)
		}
	}
}
