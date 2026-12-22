package gozcu

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func testMux() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /products/{id}", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("POST /checkout", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(502) })
	mux.HandleFunc("GET /panic", func(w http.ResponseWriter, r *http.Request) { panic("boom") })
	return mux
}

func TestRecordsRequests(t *testing.T) {
	got := make(chan []event, 10)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b []event
		if err := json.NewDecoder(r.Body).Decode(&b); err != nil {
			t.Error(err)
		}
		got <- b
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()

	c := New(srv.URL, "test")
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

	if err := c.Close(context.Background()); err != nil {
		t.Fatal(err)
	}
	batch := <-got
	want := []struct {
		endpoint string
		status   int
	}{{"/products/{id}", 200}, {"/checkout", 502}, {"/panic", 500}, {"(bilinmeyen)", 404}}
	if len(batch) != len(want) {
		t.Fatalf("%d olay geldi, %d bekleniyordu", len(batch), len(want))
	}
	for i, w := range want {
		if batch[i].Endpoint != w.endpoint || batch[i].StatusCode != w.status {
			t.Errorf("olay %d: %+v, beklenen %+v", i, batch[i], w)
		}
	}
}

func TestNeverBlocksApp(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-release }))
	defer srv.Close()
	defer close(release)

	c := New(srv.URL, "test")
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
