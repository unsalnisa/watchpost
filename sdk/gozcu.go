package gozcu

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	queueSize     = 1000
	batchSize     = 100
	flushInterval = 2 * time.Second
)

type event struct {
	Service    string    `json:"service"`
	Method     string    `json:"method"`
	Endpoint   string    `json:"endpoint"`
	StatusCode int       `json:"status_code"`
	DurationMs float64   `json:"duration_ms"`
	Timestamp  time.Time `json:"timestamp"`
}

type Client struct {
	url     string
	service string
	http    *http.Client

	queue     chan event
	quit      chan struct{}
	done      chan struct{}
	closeOnce sync.Once
	dropped   atomic.Int64
}

func New(baseURL, service string) *Client {
	c := &Client{
		url:     strings.TrimRight(baseURL, "/") + "/api/v1/events/batch",
		service: service,
		http:    &http.Client{Timeout: 5 * time.Second},
		queue:   make(chan event, queueSize),
		quit:    make(chan struct{}),
		done:    make(chan struct{}),
	}
	go c.run()
	return c
}

func (c *Client) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w}

		defer func() {
			p := recover()
			status := rec.status
			if p != nil {
				status = http.StatusInternalServerError
			} else if status == 0 {
				status = http.StatusOK
			}
			c.record(event{
				Service:    c.service,
				Method:     r.Method,
				Endpoint:   endpointName(r),
				StatusCode: status,
				DurationMs: float64(time.Since(start).Microseconds()) / 1000,
				Timestamp:  start.UTC(),
			})
			if p != nil {
				panic(p)
			}
		}()

		next.ServeHTTP(rec, r)
	})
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

func (c *Client) record(e event) {
	select {
	case c.queue <- e:
	default:
		c.dropped.Add(1)
	}
}

func (c *Client) Dropped() int64 { return c.dropped.Load() }

func (c *Client) Close(ctx context.Context) error {
	c.closeOnce.Do(func() { close(c.quit) })
	select {
	case <-c.done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (c *Client) run() {
	defer close(c.done)
	ticker := time.NewTicker(flushInterval)
	defer ticker.Stop()

	batch := make([]event, 0, batchSize)
	flush := func() {
		if len(batch) == 0 {
			return
		}
		if err := c.send(batch); err != nil {
			c.dropped.Add(int64(len(batch)))
			log.Printf("gozcu: %d olay gönderilemedi: %v", len(batch), err)
		}
		batch = batch[:0]
	}
	add := func(e event) {
		batch = append(batch, e)
		if len(batch) == batchSize {
			flush()
		}
	}

	for {
		select {
		case e := <-c.queue:
			add(e)
		case <-ticker.C:
			flush()
		case <-c.quit:
			for {
				select {
				case e := <-c.queue:
					add(e)
				default:
					flush()
					return
				}
			}
		}
	}
}

func (c *Client) send(batch []event) error {
	body, err := json.Marshal(batch)
	if err != nil {
		return err
	}
	resp, err := c.http.Post(c.url, "application/json", bytes.NewReader(body))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		return fmt.Errorf("beklenmeyen durum kodu: %d", resp.StatusCode)
	}
	return nil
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
