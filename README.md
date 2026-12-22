# Gözcü

Web uygulamalarının isteklerini, hatalarını, loglarını ve veritabanı sorgularını izleyen gözlemlenebilirlik platformu.

- **İstek izleme:** istek sayısı, hata oranı, p50, p95 ve p99
- **Hata takibi:** aynı hataların gruplanması, stack trace, çözüldü/yeniden açıldı durumu
- **Dağıtık izleme:** OpenTelemetry (OTLP/HTTP) ile servisler arası istek akışı
- **Loglar:** arama, seviye filtresi ve ilgili isteğe bağlantı
- **Veritabanı:** en yavaş sorgular
- **Alarmlar:** eşik kuralları, alarm geçmişi ve webhook bildirimi

## Çalıştırma

```bash
docker compose up --build -d
```

Örnek mağaza, ödeme servisi ve yapay trafikle birlikte:

```bash
docker compose --profile demo up --build -d
```

| Adres | İçerik |
|---|---|
| http://localhost:3000 | Dashboard |
| http://localhost:8080 | API |
| http://localhost:3001 | Grafana (platformun kendi metrikleri) |
| http://localhost:9090 | Prometheus |

## Mimari

```
Uygulama + SDK ──► Go API ──► PostgreSQL
                     │  └───► Redis (5 saniyelik sorgu önbelleği)
                     ├──► Webhook (alarmlar)
                     └──► Prometheus ──► Grafana
React dashboard ──► Go API
```

| Klasör | İçerik |
|---|---|
| `backend/` | Go API'si, migration'lar, alarm değerlendirme |
| `frontend/` | React ve TypeScript dashboard |
| `sdk/` | Go SDK'sı |
| `example/` | Demo servisleri |
| `monitoring/` | Prometheus ve Grafana ayarları |

## SDK

```go
client, err := gozcu.New(ctx, "http://localhost:8080", "magaza")
if err != nil {
	log.Fatal(err)
}
defer client.Close(context.Background())

slog.SetDefault(slog.New(client.LogHandler(slog.NewTextHandler(os.Stderr, nil))))
httpClient := &http.Client{Transport: client.Transport(http.DefaultTransport)}
handler := client.Middleware(mux)
```

Hata nedenini bildirmek için `gozcu.CaptureError(r.Context(), err)`, özel bir adımı ölçmek için `client.StartSpan(ctx, "adım")` kullanılır. Veritabanı sorguları `client.TracerProvider()` ile bir OpenTelemetry sürücüsüne (ör. `otelpgx`) bağlanarak izlenir.

Go dışındaki uygulamalar trace'lerini herhangi bir OpenTelemetry SDK'sıyla `http://localhost:8080/v1/traces` adresine gönderebilir (`http/protobuf`).

## Ayarlar

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `POSTGRES_PASSWORD` | `gozcu_dev` | Veritabanı şifresi |
| `RETENTION_DAYS` | `30` | Olay, log ve trace'lerin saklanma süresi |

## Güvenlik

Platformda kullanıcı girişi yoktur; bütün portlar yalnızca `127.0.0.1` üzerinde açılır. İnternete açmadan önce önüne kimlik doğrulama konmalıdır.

## Test

```bash
cd backend && go test ./...
cd sdk && go test ./...
cd frontend && npm ci && npm run build
```
