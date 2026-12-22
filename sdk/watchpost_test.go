package watchpost

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"go.opentelemetry.io/otel/trace"
)

func testMux() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /products/{id}", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("POST /checkout", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(502) })
	mux.HandleFunc("POST /pay", func(w http.ResponseWriter, r *http.Request) {
		CaptureError(r.Context(), errors.New("ilk"))
		CaptureError(r.Context(), errors.New("ikinci"))
		w.WriteHeader(500)
	})
	mux.HandleFunc("GET /panic", func(w http.ResponseWriter, r *http.Request) { panic("boom") })
	return mux
}

func newClient(t *testing.T, url string) *Client {
	t.Helper()
	c, err := New(context.Background(), url, "test")
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestTracePropagation(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(201) }))
	defer srv.Close()
	c := newClient(t, srv.URL)
	defer c.Close(context.Background())

	traceIDs := make(chan string, 2)
	inner := httptest.NewServer(c.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		traceIDs <- trace.SpanContextFromContext(r.Context()).TraceID().String()
	})))
	defer inner.Close()

	outer := c.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		traceIDs <- trace.SpanContextFromContext(r.Context()).TraceID().String()
		req, _ := http.NewRequestWithContext(r.Context(), "GET", inner.URL, nil)
		resp, err := (&http.Client{Transport: c.Transport(http.DefaultTransport)}).Do(req)
		if err != nil {
			t.Error(err)
			return
		}
		resp.Body.Close()
	}))
	outer.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/", nil))
	if a, b := <-traceIDs, <-traceIDs; a != b {
		t.Errorf("trace servisler arasında koptu: %s != %s", a, b)
	}
}

func TestLogHandler(t *testing.T) {
	got := make(chan []map[string]any, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/logs/batch" {
			var b []map[string]any
			json.NewDecoder(r.Body).Decode(&b)
			got <- b
		}
		w.WriteHeader(201)
	}))
	defer srv.Close()
	c := newClient(t, srv.URL)
	logger := slog.New(c.LogHandler(slog.DiscardHandler))
	logger.Info("discard kapalı olduğu için gönderilmez")

	logger = slog.New(c.LogHandler(slog.NewTextHandler(io.Discard, nil)))
	ctx, span := c.StartSpan(context.Background(), "iş")
	logger.With("a", 1).WithGroup("g").ErrorContext(ctx, "patladı", "hata", errors.New("x"))
	span.End()
	c.Close(context.Background())

	batch := <-got
	if len(batch) != 1 {
		t.Fatalf("%d log geldi", len(batch))
	}
	l := batch[0]
	attrs := l["attributes"].(map[string]any)
	if l["level"] != "error" || l["trace_id"] != span.SpanContext().TraceID().String() || attrs["a"] != 1.0 || attrs["g.hata"] != "x" {
		t.Errorf("%v", l)
	}
}

func TestRecordsRequests(t *testing.T) {
	got := make(chan []event, 10)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/events/batch" {
			return
		}
		var b []event
		if err := json.NewDecoder(r.Body).Decode(&b); err != nil {
			t.Error(err)
		}
		got <- b
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	c := newClient(t, srv.URL)
	h := c.Middleware(testMux())
	call := func(method, path string) (panicked bool) {
		defer func() { panicked = recover() != nil }()
		h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(method, path, nil))
		return
	}
	call("GET", "/products/42")
	call("POST", "/checkout")
	if !call("GET", "/panic") {
		t.Error("SDK panic'i yuttu")
	}
	call("GET", "/yok")
	call("POST", "/pay")

	if err := c.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
	batch := <-got
	want := []struct {
		endpoint string
		status   int
		err      string
	}{
		{"/products/{id}", 200, ""},
		{"/checkout", 502, "http: 502 Bad Gateway"},
		{"/panic", 500, "panic: boom"},
		{"(bilinmeyen)", 404, ""},
		{"/pay", 500, "error: ilk"},
	}
	if len(batch) != len(want) {
		t.Fatalf("%d olay geldi, %d bekleniyordu", len(batch), len(want))
	}
	for i, w := range want {
		if batch[i].Endpoint != w.endpoint || batch[i].StatusCode != w.status {
			t.Errorf("olay %d: %+v, beklenen %+v", i, batch[i], w)
		}
		if len(batch[i].TraceID) != 32 {
			t.Errorf("olay %d trace kimliği yok", i)
		}
		gotErr := ""
		if e := batch[i].Error; e != nil {
			gotErr = e.Type + ": " + e.Message
		}
		if gotErr != w.err {
			t.Errorf("olay %d hatası: %q, beklenen %q", i, gotErr, w.err)
		}
	}
	if s := batch[2].Error.Stack; !strings.HasPrefix(s, "panic(") || !strings.Contains(s, "watchpost_test.go") {
		t.Errorf("stack çöken satırı göstermiyor: %s", s)
	}

	CaptureError(context.Background(), errors.New("x"))
}

func TestNeverBlocksApp(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-release }))
	defer srv.Close()
	defer close(release)

	c := newClient(t, srv.URL)
	h := c.Middleware(testMux())
	start := time.Now()
	for range queueSize * 3 {
		h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/products/1", nil))
	}
	if d := time.Since(start); d > time.Second {
		t.Errorf("uygulama bekletildi: %v", d)
	}
	if c.Dropped() == 0 {
		t.Error("kutu taştığı halde olay atılmadı")
	}
}
