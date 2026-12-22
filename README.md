# Gözcü

Web uygulamalarının isteklerini, hata oranlarını ve yanıt sürelerini izleyen bir gözlemlenebilirlik platformu.

## Bileşenler

- `backend/`: olayları kabul eden ve istatistik üreten Go API'si (PostgreSQL)
- `sdk/`: Go uygulamalarına eklenen izleme kütüphanesi
- `example/`: SDK'yı kullanan örnek mağaza uygulaması

## Çalıştırma

```bash
docker compose up --build
```

API `localhost:8080`, örnek mağaza `localhost:9000` adresinde açılır.

## API

| Metod | Adres | Açıklama |
|---|---|---|
| GET | `/health` | Servis ve veritabanı durumu |
| POST | `/api/v1/events` | Tek olay kaydeder |
| POST | `/api/v1/events/batch` | 1-1000 olayı toplu kaydeder |
| GET | `/api/v1/events?service=&limit=` | Son olayları listeler |
| GET | `/api/v1/stats?service=&window=` | Hata oranı, ortalama, p50, p95 ve p99 |

## SDK

```go
client := gozcu.New("http://localhost:8080", "magaza")
handler := client.Middleware(mux)
```

## Test

```bash
cd sdk && go test ./...
```
