package watchpost

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"sync/atomic"
	"time"
)

const (
	queueSize     = 1000
	batchSize     = 100
	flushInterval = 2 * time.Second
)

var sdkLog = log.New(os.Stderr, "watchpost: ", log.LstdFlags)

type batcher[T any] struct {
	url     string
	client  *http.Client
	queue   chan T
	quit    chan struct{}
	done    chan struct{}
	dropped *atomic.Int64
}

func newBatcher[T any](url string, client *http.Client, dropped *atomic.Int64) *batcher[T] {
	b := &batcher[T]{
		url:     url,
		client:  client,
		queue:   make(chan T, queueSize),
		quit:    make(chan struct{}),
		done:    make(chan struct{}),
		dropped: dropped,
	}
	go b.run()
	return b
}

func (b *batcher[T]) add(item T) {
	select {
	case b.queue <- item:
	default:
		b.dropped.Add(1)
	}
}

func (b *batcher[T]) run() {
	defer close(b.done)
	ticker := time.NewTicker(flushInterval)
	defer ticker.Stop()

	batch := make([]T, 0, batchSize)
	flush := func() {
		if len(batch) == 0 {
			return
		}
		if err := b.send(batch); err != nil {
			b.dropped.Add(int64(len(batch)))
			sdkLog.Printf("could not send %d records: %v", len(batch), err)
		}
		batch = batch[:0]
	}
	collect := func(item T) {
		batch = append(batch, item)
		if len(batch) == batchSize {
			flush()
		}
	}

	for {
		select {
		case item := <-b.queue:
			collect(item)
		case <-ticker.C:
			flush()
		case <-b.quit:
			for {
				select {
				case item := <-b.queue:
					collect(item)
				default:
					flush()
					return
				}
			}
		}
	}
}

func (b *batcher[T]) send(batch []T) error {
	body, err := json.Marshal(batch)
	if err != nil {
		return err
	}
	resp, err := b.client.Post(b.url, "application/json", bytes.NewReader(body))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		return fmt.Errorf("unexpected status code: %d", resp.StatusCode)
	}
	return nil
}
