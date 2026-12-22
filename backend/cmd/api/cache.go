package main

import (
	"bytes"
	"context"
	"net/http"
	"time"

	"github.com/redis/go-redis/v9"
)

type responseCache struct {
	client *redis.Client
	ttl    time.Duration
}

func newResponseCache(addr string, ttl time.Duration) *responseCache {
	return &responseCache{
		client: redis.NewClient(&redis.Options{
			Addr:         addr,
			DialTimeout:  200 * time.Millisecond,
			ReadTimeout:  200 * time.Millisecond,
			WriteTimeout: 200 * time.Millisecond,
			MaxRetries:   -1,
		}),
		ttl: ttl,
	}
}

type bufferedResponse struct {
	header http.Header
	body   bytes.Buffer
	status int
}

func (b *bufferedResponse) Header() http.Header         { return b.header }
func (b *bufferedResponse) Write(p []byte) (int, error) { return b.body.Write(p) }
func (b *bufferedResponse) WriteHeader(status int)      { b.status = status }

func (c *responseCache) wrap(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		key := "watchpost:cache:" + r.URL.Path + "?" + r.URL.Query().Encode()
		if body, err := c.client.Get(r.Context(), key).Bytes(); err == nil {
			cacheResults.WithLabelValues("hit").Inc()
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-Cache", "HIT")
			w.Write(body)
			return
		}
		cacheResults.WithLabelValues("miss").Inc()

		buf := &bufferedResponse{header: w.Header(), status: http.StatusOK}
		next(buf, r)
		w.Header().Set("X-Cache", "MISS")
		w.WriteHeader(buf.status)
		w.Write(buf.body.Bytes())

		if buf.status == http.StatusOK {
			ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 200*time.Millisecond)
			defer cancel()
			c.client.Set(ctx, key, buf.body.Bytes(), c.ttl)
		}
	}
}
