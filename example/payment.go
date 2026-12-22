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
			fail(w, r, "banka cevap vermedi", errors.New("banka bağlantısı zaman aşımına uğradı"))
			return
		case n < 8:
			fail(w, r, "ödeme işlenemedi", errors.New("işlem kilidi alınamadı"))
			return
		}
		slog.InfoContext(r.Context(), "ödeme alındı")
		writeJSON(w, map[string]string{"status": "ok"})
	})
}
