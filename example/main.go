package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math/rand/v2"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	gozcu "gozcu/sdk"
)

func main() {
	gozcuURL := os.Getenv("GOZCU_URL")
	if gozcuURL == "" {
		gozcuURL = "http://localhost:8080"
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /products/{id}", func(w http.ResponseWriter, r *http.Request) {
		sleepMs(20, 60)
		fmt.Fprintf(w, "ürün %s\n", r.PathValue("id"))
	})
	mux.HandleFunc("GET /search", func(w http.ResponseWriter, r *http.Request) {
		if rand.IntN(100) < 5 {
			sleepMs(2000, 3000)
		} else {
			sleepMs(50, 100)
		}
		fmt.Fprintln(w, "arama sonuçları")
	})
	mux.HandleFunc("POST /checkout", func(w http.ResponseWriter, r *http.Request) {
		sleepMs(100, 300)
		if rand.IntN(100) < 20 {
			http.Error(w, "ödeme servisi cevap vermedi", http.StatusInternalServerError)
			return
		}
		fmt.Fprintln(w, "ödeme alındı")
	})

	client := gozcu.New(gozcuURL, "magaza")
	srv := &http.Server{Addr: ":9000", Handler: client.Middleware(mux)}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		log.Println("Mağaza :9000 adresinde açık")
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("sunucu düzgün kapanamadı: %v", err)
	}
	if err := client.Close(shutdownCtx); err != nil {
		log.Printf("son olaylar gönderilemedi: %v", err)
	}
	log.Println("Mağaza kapandı")
}

func sleepMs(min, max int) {
	time.Sleep(time.Duration(min+rand.IntN(max-min)) * time.Millisecond)
}
