package main

import (
	"context"
	"log"
	"time"
)

func (s *eventStore) runRetention(ctx context.Context, keep time.Duration) {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		cutoff := time.Now().Add(-keep)
		for _, stmt := range []string{
			`DELETE FROM events WHERE occurred_at < $1`,
			`DELETE FROM logs WHERE occurred_at < $1`,
			`DELETE FROM spans WHERE start_time < $1`,
		} {
			if _, err := s.pool.Exec(ctx, stmt, cutoff); err != nil && ctx.Err() == nil {
				log.Printf("could not delete old data: %v", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
