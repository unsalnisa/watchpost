package watchpost

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"runtime/debug"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

const (
	maxMessageLen = 1000
	maxStackLen   = 8000
)

var propagator = propagation.TraceContext{}

type event struct {
	Service    string    `json:"service"`
	Method     string    `json:"method"`
	Endpoint   string    `json:"endpoint"`
	StatusCode int       `json:"status_code"`
	DurationMs float64   `json:"duration_ms"`
	Timestamp  time.Time `json:"timestamp"`

	TraceID string     `json:"trace_id"`
	Error   *errorInfo `json:"error,omitempty"`
}

type errorInfo struct {
	Type    string `json:"type"`
	Message string `json:"message"`
	Stack   string `json:"stack,omitempty"`
}

type errorSlot struct {
	mu  sync.Mutex
	err error
}

type slotKey struct{}

func CaptureError(ctx context.Context, err error) {
	slot, ok := ctx.Value(slotKey{}).(*errorSlot)
	if !ok || err == nil {
		return
	}
	slot.mu.Lock()
	defer slot.mu.Unlock()
	if slot.err == nil {
		slot.err = err
	}
}

type Client struct {
	service   string
	events    *batcher[event]
	logs      *batcher[logEntry]
	traces    *sdktrace.TracerProvider
	tracer    trace.Tracer
	dropped   atomic.Int64
	closeOnce sync.Once
}

func New(ctx context.Context, baseURL, service string) (*Client, error) {
	baseURL = strings.TrimRight(baseURL, "/")
	exporter, err := otlptracehttp.New(ctx,
		otlptracehttp.WithEndpointURL(baseURL+"/v1/traces"),
		otlptracehttp.WithTimeout(5*time.Second))
	if err != nil {
		return nil, fmt.Errorf("trace gönderici oluşturulamadı: %w", err)
	}
	c := &Client{service: service}
	c.traces = sdktrace.NewTracerProvider(
		sdktrace.WithBatcher(exporter, sdktrace.WithBatchTimeout(flushInterval)),
		sdktrace.WithResource(resource.NewSchemaless(attribute.String("service.name", service))))
	c.tracer = c.traces.Tracer("github.com/unsalnisa/watchpost/sdk")

	httpClient := &http.Client{Timeout: 5 * time.Second}
	c.events = newBatcher[event](baseURL+"/api/v1/events/batch", httpClient, &c.dropped)
	c.logs = newBatcher[logEntry](baseURL+"/api/v1/logs/batch", httpClient, &c.dropped)
	return c, nil
}

func (c *Client) TracerProvider() trace.TracerProvider { return c.traces }

func (c *Client) StartSpan(ctx context.Context, name string) (context.Context, trace.Span) {
	return c.tracer.Start(ctx, name)
}

func (c *Client) Transport(base http.RoundTripper) http.RoundTripper {
	return otelhttp.NewTransport(base,
		otelhttp.WithTracerProvider(c.traces),
		otelhttp.WithPropagators(propagator))
}

func (c *Client) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w}
		slot := &errorSlot{}
		ctx := propagator.Extract(r.Context(), propagation.HeaderCarrier(r.Header))
		ctx, span := c.tracer.Start(ctx, r.Method, trace.WithSpanKind(trace.SpanKindServer))
		r = r.WithContext(context.WithValue(ctx, slotKey{}, slot))

		defer func() {
			p := recover()
			status := rec.status
			if p != nil {
				status = http.StatusInternalServerError
			} else if status == 0 {
				status = http.StatusOK
			}
			endpoint := endpointName(r)
			info := describeError(p, slot, status)
			span.SetName(r.Method + " " + endpoint)
			span.SetAttributes(
				attribute.String("http.request.method", r.Method),
				attribute.String("http.route", endpoint),
				attribute.String("url.path", r.URL.Path),
				attribute.Int("http.response.status_code", status))
			if info != nil {
				span.SetStatus(codes.Error, info.Message)
			}
			span.End()
			c.events.add(event{
				Service:    c.service,
				Method:     r.Method,
				Endpoint:   endpoint,
				StatusCode: status,
				DurationMs: float64(time.Since(start).Microseconds()) / 1000,
				Timestamp:  start.UTC(),
				TraceID:    span.SpanContext().TraceID().String(),
				Error:      info,
			})
			if p != nil {
				panic(p)
			}
		}()

		next.ServeHTTP(rec, r)
	})
}

func describeError(p any, slot *errorSlot, status int) *errorInfo {
	if p == http.ErrAbortHandler {
		return nil
	}
	if p != nil {
		return &errorInfo{Type: "panic", Message: truncate(fmt.Sprint(p), maxMessageLen), Stack: panicStack()}
	}
	slot.mu.Lock()
	defer slot.mu.Unlock()
	if slot.err != nil {
		return &errorInfo{Type: "error", Message: truncate(slot.err.Error(), maxMessageLen)}
	}
	if status >= 500 {
		return &errorInfo{Type: "http", Message: fmt.Sprintf("%d %s", status, http.StatusText(status))}
	}
	return nil
}

func panicStack() string {
	s := string(debug.Stack())
	if i := strings.Index(s, "\npanic("); i >= 0 {
		s = s[i+1:]
	}
	return truncate(s, maxStackLen)
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return strings.ToValidUTF8(s[:max], "")
}

func endpointName(r *http.Request) string {
	if r.Pattern == "" {
		return "(bilinmeyen)"
	}
	if _, path, ok := strings.Cut(r.Pattern, " "); ok {
		return path
	}
	return r.Pattern
}

func (c *Client) Dropped() int64 { return c.dropped.Load() }

func (c *Client) Close(ctx context.Context) error {
	c.closeOnce.Do(func() {
		close(c.events.quit)
		close(c.logs.quit)
	})
	err := c.traces.Shutdown(ctx)
	for _, done := range []chan struct{}{c.events.done, c.logs.done} {
		select {
		case <-done:
		case <-ctx.Done():
			return errors.Join(err, ctx.Err())
		}
	}
	return err
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	if r.status == 0 && code >= 200 {
		r.status = code
	}
	r.ResponseWriter.WriteHeader(code)
}

func (r *statusRecorder) Write(b []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	return r.ResponseWriter.Write(b)
}

func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }
