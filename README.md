# Watchpost

A self-hosted observability platform for web applications. Watchpost collects requests, errors, logs, and distributed traces from your services, stores them in PostgreSQL, and shows them in a live dashboard with alerting.

It runs with one Docker Compose command, ships with a Go SDK, and accepts traces from any OpenTelemetry-compatible application.

![Watchpost overview with a firing alert, request charts, and endpoint statistics](docs/images/overview.jpg)

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Architecture](#architecture)
- [Instrument a Go service](#instrument-a-go-service)
- [Send data from other languages](#send-data-from-other-languages)
- [Alerts](#alerts)
- [API reference](#api-reference)
- [Configuration](#configuration)
- [Development](#development)
- [Security](#security)
- [Limitations](#limitations)
- [License](#license)

## Features

| Area | What it does |
|---|---|
| **Request monitoring** | Request count, error rate, and p50 / p95 / p99 latency per service and endpoint, compared with the previous period |
| **Error tracking** | Groups repeated errors, keeps stack traces, separates application frames from library frames, and reopens a resolved error when it happens again |
| **Distributed tracing** | Receives OpenTelemetry traces and shows each request as a waterfall across services |
| **Logs** | Message search, level filter, structured attributes, and a link from each log to the request that produced it |
| **Database queries** | Finds the queries that use the most database time and links to the slowest example |
| **Alerts** | Threshold rules on error rate, latency, or traffic, with incident history and webhook notifications |
| **Dashboard** | Command palette (<kbd>⌘K</kbd> / <kbd>Ctrl K</kbd>), light and dark themes, pausable live refresh, and a layout for phones |
| **Self-monitoring** | Watchpost exposes its own Prometheus metrics and includes a ready-made Grafana dashboard |

<table>
  <tr>
    <td width="72%"><img src="docs/images/trace.jpg" alt="Trace waterfall of a failed checkout request crossing two services, with its logs"></td>
    <td><img src="docs/images/mobile.jpg" alt="Overview page on a phone"></td>
  </tr>
</table>

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Docker Compose.

```bash
git clone https://github.com/unsalnisa/watchpost.git
cd watchpost
docker compose --profile demo up --build -d
```

Open **http://localhost:3000**. The `demo` profile starts a sample shop, a payment service, and a traffic generator, so data appears within a few seconds. The sample services fail and slow down on purpose to give you something to investigate.

To run the platform without the sample services:

```bash
docker compose up --build -d
```

| Address | Service |
|---|---|
| http://localhost:3000 | Dashboard |
| http://localhost:8080 | API and OTLP endpoint |
| http://localhost:3001 | Grafana, showing Watchpost's own metrics |
| http://localhost:9090 | Prometheus |
| http://localhost:9000 | Sample shop (`demo` profile only) |
| `localhost:5433` | PostgreSQL |
| `localhost:6379` | Redis |

Stop everything and keep the data:

```bash
docker compose --profile demo down
```

## Architecture

```mermaid
flowchart LR
    app["Your services<br/>Go SDK or OpenTelemetry"] -->|"events, logs, traces"| api["Go API"]
    ui["React dashboard"] --> api
    api --> pg[("PostgreSQL")]
    api --> redis[("Redis<br/>query cache")]
    api -->|"alerts"| hook["Webhook"]
    prom["Prometheus"] -->|"scrapes /metrics"| api
    grafana["Grafana"] --> prom
```

**Ingestion.** The SDK queues events and logs in memory and sends them in batches of up to 100, at least every 2 seconds. It never blocks the application: if the queue is full, new records are dropped and counted. The API writes each batch to PostgreSQL with `COPY`.

**Error grouping.** Each error gets a fingerprint from its type, HTTP method, endpoint, and a normalized message in which variable parts such as order numbers are replaced. Matching errors increase the count of one group.

**Queries.** Aggregated dashboard queries are cached in Redis for 5 seconds. If Redis is unavailable, the API reads from PostgreSQL directly.

**Alert evaluation.** Rules are checked every 15 seconds. A PostgreSQL advisory lock keeps several API instances from evaluating the same rules at once.

**Retention.** An hourly job deletes events, logs, and spans that are older than the retention period.

### Tech stack

| Layer | Technology |
|---|---|
| Backend | Go 1.26, `net/http`, pgx |
| Frontend | React 19, TypeScript, Vite, hand-written SVG charts |
| Storage | PostgreSQL, Redis |
| Telemetry | OpenTelemetry, Prometheus, Grafana |
| Packaging | Docker Compose, nginx |

### Project structure

```
backend/      Go API, database migrations, alert evaluation
frontend/     React dashboard
sdk/          Go SDK
example/      Sample shop, payment service, and traffic generator
monitoring/   Prometheus and Grafana configuration
```

## Instrument a Go service

Install the SDK:

```bash
go get github.com/unsalnisa/watchpost/sdk
```

Wrap your HTTP handler:

```go
package main

import (
	"context"
	"log"
	"log/slog"
	"net/http"
	"os"

	watchpost "github.com/unsalnisa/watchpost/sdk"
)

func main() {
	ctx := context.Background()

	client, err := watchpost.New(ctx, "http://localhost:8080", "orders")
	if err != nil {
		log.Fatal(err)
	}
	defer client.Close(ctx)

	slog.SetDefault(slog.New(client.LogHandler(slog.NewTextHandler(os.Stderr, nil))))

	mux := http.NewServeMux()
	mux.HandleFunc("GET /orders/{id}", func(w http.ResponseWriter, r *http.Request) {
		slog.InfoContext(r.Context(), "order viewed", "id", r.PathValue("id"))
		w.Write([]byte("ok"))
	})

	log.Print(http.ListenAndServe(":4000", client.Middleware(mux)))
}
```

`Middleware` records every request, captures panics with their stack traces, and starts a trace. The rest is optional:

| Function | Purpose |
|---|---|
| `watchpost.CaptureError(ctx, err)` | Attach the cause of a failed request |
| `client.Transport(base)` | Continue the trace into services you call over HTTP |
| `client.StartSpan(ctx, name)` | Measure a specific step |
| `client.LogHandler(next)` | Send `log/slog` records and link them to the current trace |
| `client.TracerProvider()` | Connect OpenTelemetry instrumentation, such as `otelpgx` for database queries |
| `client.Dropped()` | Number of records lost to a full queue or a failed delivery |
| `client.Close(ctx)` | Send remaining records before shutdown |

Pass `r.Context()` to log and error calls. Without it, records cannot be linked to their request.

## Send data from other languages

**Traces.** Point any OpenTelemetry SDK at Watchpost using OTLP over HTTP with protobuf encoding:

```bash
export OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://localhost:8080/v1/traces
export OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf
export OTEL_SERVICE_NAME=orders
```

**Requests and errors.** Request statistics and error groups come from events rather than traces, so send those as well:

```bash
curl -X POST http://localhost:8080/api/v1/events \
  -H 'Content-Type: application/json' \
  -d '{
    "service": "orders",
    "method": "GET",
    "endpoint": "/orders/{id}",
    "status_code": 500,
    "duration_ms": 42.5,
    "error": { "type": "error", "message": "database connection refused" }
  }'
```

**Logs.**

```bash
curl -X POST http://localhost:8080/api/v1/logs/batch \
  -H 'Content-Type: application/json' \
  -d '[{ "service": "orders", "level": "warn", "message": "stock is low", "attributes": { "sku": "A-12" } }]'
```

Use route patterns such as `/orders/{id}` for `endpoint`, not real paths. Otherwise every ID becomes a separate endpoint.

## Alerts

Create rules on the dashboard's **Alerts** page or through the API:

```bash
curl -X POST http://localhost:8080/api/v1/alerts/rules \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "Checkout errors",
    "service": "orders",
    "endpoint": "/checkout",
    "metric": "error_rate",
    "operator": "gt",
    "threshold": 5,
    "window_seconds": 300,
    "webhook_url": "https://example.com/hooks/alerts"
  }'
```

| Field | Values |
|---|---|
| `metric` | `error_rate` (percent), `p95_ms`, `p99_ms`, `request_count` |
| `operator` | `gt` (default) or `lt` |
| `window_seconds` | 60 to 86400, default 300 |
| `min_requests` | Requests needed in the window before an error-rate or latency rule can fire, default 10 |
| `endpoint`, `webhook_url` | Optional |

Watchpost sends a `POST` request to the webhook when an alert starts and when it ends:

```json
{
  "text": "🚨 Firing: Checkout errors (orders/checkout) error rate = 11.2%, threshold 5%",
  "status": "firing",
  "rule": "Checkout errors",
  "service": "orders",
  "endpoint": "/checkout",
  "metric": "error_rate",
  "value": 11.2,
  "threshold": 5
}
```

`status` is `firing` or `resolved`. The `text` field makes the payload usable with Slack-style incoming webhooks.

## API reference

List and statistics endpoints accept `service` and `window` (for example `15m`, `1h`, or `24h`; from `1m` to `168h`) where they apply.

| Method | Path | Description |
|---|---|---|
| `POST` | `/v1/traces` | Receive OTLP traces (protobuf) |
| `POST` | `/api/v1/events` | Record one request event |
| `POST` | `/api/v1/events/batch` | Record up to 1,000 events |
| `POST` | `/api/v1/logs/batch` | Record log entries |
| `GET` | `/api/v1/services` | List known services |
| `GET` | `/api/v1/overview` | Totals for the current and previous period |
| `GET` | `/api/v1/timeseries` | Chart data; also accepts `endpoint` |
| `GET` | `/api/v1/stats` | Statistics per endpoint |
| `GET` | `/api/v1/queries` | Database query statistics |
| `GET` | `/api/v1/events` | Recent request events |
| `GET` | `/api/v1/logs` | Logs; filter with `level`, `q`, `trace_id`, `limit` |
| `GET` | `/api/v1/traces` | Traces; filter with `errors`, `min_ms`, `sort=duration`, `limit` |
| `GET` | `/api/v1/traces/{id}` | All spans of one trace |
| `GET` | `/api/v1/errors` | Error groups; filter with `status` (`open`, `resolved`, `all`) |
| `GET` `PATCH` | `/api/v1/errors/{id}` | Read a group, or set its `status` to `open` or `resolved` |
| `GET` `POST` | `/api/v1/alerts/rules` | List or create alert rules |
| `PATCH` `DELETE` | `/api/v1/alerts/rules/{id}` | Enable, disable, or delete a rule |
| `GET` | `/api/v1/alerts/incidents` | Alert history |
| `GET` | `/health` | Health check |
| `GET` | `/metrics` | Prometheus metrics |

## Configuration

Set these variables in the shell or in a `.env` file next to `docker-compose.yml`:

| Variable | Default | Description |
|---|---|---|
| `POSTGRES_PASSWORD` | `watchpost_dev` | Database password. PostgreSQL applies it only when the database is first created |
| `RETENTION_DAYS` | `30` | Days to keep events, logs, and traces |

## Development

You need Go 1.26 and Node.js 24.

Start the platform, then run the dashboard with hot reload. It forwards API requests to `localhost:8080`:

```bash
docker compose up --build -d
cd frontend
npm ci
npm run dev
```

Run the tests and the type check:

```bash
(cd backend && go test ./...)
(cd sdk && go test ./...)
(cd frontend && npm ci && npm run build)
```

Database migrations live in `backend/internal/db/migrations` and run when the API starts.

## Security

Watchpost has **no user accounts or authentication**. Every port is bound to `127.0.0.1`, so only your own machine can reach it.

Before you expose it to a network:

- Put it behind a reverse proxy that handles authentication and TLS.
- Change `POSTGRES_PASSWORD` before the first start.
- Remember that anyone who can create an alert rule can make the server send requests to a webhook address of their choice.
- Avoid putting personal data or secrets in log messages, attributes, or error text. Watchpost stores them as received.

## Limitations

- The SDK covers Go only. Other languages can send traces through OpenTelemetry and use the HTTP API for the rest.
- The SDK does not retry events and logs that fail to send, so data is lost while the API is unreachable.
- Notifications are sent through webhooks only.
- Traces are accepted as OTLP over HTTP with protobuf. OTLP over gRPC and JSON are not supported.

## License

[MIT](LICENSE)
