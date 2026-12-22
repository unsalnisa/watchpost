package main

import (
	"errors"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"time"
)

func registerPayment(mux *http.ServeMux) {
	mux.HandleFunc("POST /charge", func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(time.Duration(50+rand.IntN(150)) * time.Millisecond)
		switch n := rand.IntN(100); {
		case n < 5:
			fail(w, r, "bank did not respond", errors.New("bank connection timed out"))
			return
		case n < 8:
			fail(w, r, "could not process payment", errors.New("could not acquire transaction lock"))
			return
		}
		slog.InfoContext(r.Context(), "payment received")
		writeJSON(w, map[string]string{"status": "ok"})
	})
}
