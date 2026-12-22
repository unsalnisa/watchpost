package main

import "testing"

func TestFingerprintGrouping(t *testing.T) {
	fp := func(endpoint, typ, msg string) string {
		e := Event{Method: "POST", Endpoint: endpoint, Error: &ErrorInfo{Type: typ}}
		return fingerprint(e, normalizeMessage(msg))
	}
	base := fp("/checkout", "error", "order 4812: timed out")

	if fp("/checkout", "error", "order 77: timed out") != base {
		t.Error("errors that differ only by number should share a group")
	}
	for name, other := range map[string]string{
		"message":  fp("/checkout", "error", "order 4812: out of stock"),
		"endpoint": fp("/refund", "error", "order 4812: timed out"),
		"type":     fp("/checkout", "panic", "order 4812: timed out"),
	} {
		if other == base {
			t.Errorf("a different %s should give a different group", name)
		}
	}
}

func TestNormalizeMessage(t *testing.T) {
	for in, want := range map[string]string{
		"user 42 not found":                           "user # not found",
		"id=550e8400-e29b-41d4-a716-446655440000 yok": "id=# yok",
		"adres 0xc000012340":                          "adres #",
		"connection lost":                             "connection lost",
	} {
		if got := normalizeMessage(in); got != want {
			t.Errorf("%q -> %q, want %q", in, got, want)
		}
	}
}

func TestCleanText(t *testing.T) {
	if got := cleanText("a\x00şb", 3); got != "a" {
		t.Errorf("cut-off letter and NUL should be removed: %q", got)
	}
}
