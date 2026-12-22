package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

const maxWindow = 7 * 24 * time.Hour

var traceIDPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

func decodeJSON(w http.ResponseWriter, r *http.Request, maxBytes int64, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "request too large")
			return false
		}
		writeError(w, http.StatusBadRequest, "invalid JSON: "+err.Error())
		return false
	}
	return true
}

func parseWindow(w http.ResponseWriter, r *http.Request) (time.Duration, bool) {
	s := r.URL.Query().Get("window")
	if s == "" {
		return time.Hour, true
	}
	d, err := time.ParseDuration(s)
	if err != nil || d < time.Minute || d > maxWindow {
		writeError(w, http.StatusBadRequest, "invalid window: use a value like 15m, 1h, or 24h (from 1m to 168h)")
		return 0, false
	}
	return d, true
}

func parseLimit(w http.ResponseWriter, r *http.Request, fallback, max int) (int, bool) {
	s := r.URL.Query().Get("limit")
	if s == "" {
		return fallback, true
	}
	n, err := strconv.Atoi(s)
	if err != nil || n < 1 || n > max {
		writeError(w, http.StatusBadRequest, "limit must be a number from 1 to "+strconv.Itoa(max))
		return 0, false
	}
	return n, true
}

func validTraceID(s string) string {
	if traceIDPattern.MatchString(s) {
		return s
	}
	return ""
}

func serverError(w http.ResponseWriter, msg string, err error) {
	if !errors.Is(err, context.Canceled) {
		log.Printf("%s: %v", msg, err)
	}
	writeError(w, http.StatusInternalServerError, msg)
}
