package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net/http"
	"sync"
	"time"
)

func runTraffic(ctx context.Context, shopURL string) {
	client := &http.Client{Timeout: 10 * time.Second}
	var workers sync.WaitGroup
	for range 3 {
		workers.Go(func() {
			for {
				visit(ctx, client, shopURL)
				select {
				case <-ctx.Done():
					return
				case <-time.After(time.Duration(300+rand.IntN(1400)) * time.Millisecond):
				}
			}
		})
	}
	log.Printf("generating traffic: %s", shopURL)
	workers.Wait()
}

func visit(ctx context.Context, client *http.Client, shopURL string) {
	method, path := http.MethodGet, fmt.Sprintf("/products/%d", 1+rand.IntN(12))
	switch n := rand.IntN(100); {
	case n < 1:
		path = "/products/13"
	case n < 30:
		path = "/search?q=1"
	case n < 55:
		method, path = http.MethodPost, "/checkout"
	}
	req, err := http.NewRequestWithContext(ctx, method, shopURL+path, nil)
	if err != nil {
		return
	}
	resp, err := client.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, resp.Body)
}
