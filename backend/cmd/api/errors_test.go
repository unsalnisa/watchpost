package main

import "testing"

func TestFingerprintGrouping(t *testing.T) {
	fp := func(endpoint, typ, msg string) string {
		e := Event{Method: "POST", Endpoint: endpoint, Error: &ErrorInfo{Type: typ}}
		return fingerprint(e, normalizeMessage(msg))
	}
	base := fp("/checkout", "error", "sipariş 4812: zaman aşımı")

	if fp("/checkout", "error", "sipariş 77: zaman aşımı") != base {
		t.Error("sadece numarası farklı hatalar aynı grupta olmalı")
	}
	for name, other := range map[string]string{
		"mesaj":    fp("/checkout", "error", "sipariş 4812: stok yok"),
		"endpoint": fp("/refund", "error", "sipariş 4812: zaman aşımı"),
		"tür":      fp("/checkout", "panic", "sipariş 4812: zaman aşımı"),
	} {
		if other == base {
			t.Errorf("%s farklıysa grup da farklı olmalı", name)
		}
	}
}

func TestNormalizeMessage(t *testing.T) {
	for in, want := range map[string]string{
		"kullanıcı 42 yok":                            "kullanıcı # yok",
		"id=550e8400-e29b-41d4-a716-446655440000 yok": "id=# yok",
		"adres 0xc000012340":                          "adres #",
		"bağlantı koptu":                              "bağlantı koptu",
	} {
		if got := normalizeMessage(in); got != want {
			t.Errorf("%q -> %q, beklenen %q", in, got, want)
		}
	}
}

func TestCleanText(t *testing.T) {
	if got := cleanText("a\x00şb", 3); got != "a" {
		t.Errorf("kesilen harf ve NUL atılmalı: %q", got)
	}
}
