ALTER TABLE events ADD COLUMN trace_id TEXT NOT NULL DEFAULT '';

CREATE TABLE logs (
    id          BIGSERIAL PRIMARY KEY,
    service     TEXT NOT NULL,
    level       TEXT NOT NULL CHECK (level IN ('debug', 'info', 'warn', 'error')),
    message     TEXT NOT NULL,
    trace_id    TEXT NOT NULL DEFAULT '',
    attributes  JSONB NOT NULL DEFAULT '{}',
    occurred_at TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_logs_occurred_at ON logs (occurred_at DESC);
CREATE INDEX idx_logs_service_time ON logs (service, occurred_at DESC);
CREATE INDEX idx_logs_trace ON logs (trace_id) WHERE trace_id <> '';

CREATE TABLE spans (
    trace_id       TEXT NOT NULL,
    span_id        TEXT NOT NULL,
    parent_span_id TEXT NOT NULL DEFAULT '',
    service        TEXT NOT NULL,
    name           TEXT NOT NULL,
    kind           TEXT NOT NULL,
    start_time     TIMESTAMPTZ NOT NULL,
    duration_ms    DOUBLE PRECISION NOT NULL CHECK (duration_ms >= 0),
    is_error       BOOLEAN NOT NULL DEFAULT false,
    status_message TEXT NOT NULL DEFAULT '',
    query_text     TEXT NOT NULL DEFAULT '',
    attributes     JSONB NOT NULL DEFAULT '{}',
    PRIMARY KEY (trace_id, span_id)
);

CREATE INDEX idx_spans_start_time ON spans (start_time DESC);
CREATE INDEX idx_spans_roots ON spans (start_time DESC) WHERE parent_span_id = '';
CREATE INDEX idx_spans_queries ON spans (start_time DESC) WHERE query_text <> '';

CREATE TABLE alert_rules (
    id             BIGSERIAL PRIMARY KEY,
    name           TEXT NOT NULL,
    service        TEXT NOT NULL,
    endpoint       TEXT NOT NULL DEFAULT '',
    metric         TEXT NOT NULL CHECK (metric IN ('error_rate', 'p95_ms', 'p99_ms', 'request_count')),
    operator       TEXT NOT NULL CHECK (operator IN ('gt', 'lt')),
    threshold      DOUBLE PRECISION NOT NULL CHECK (threshold >= 0),
    window_seconds INTEGER NOT NULL CHECK (window_seconds BETWEEN 60 AND 86400),
    min_requests   INTEGER NOT NULL DEFAULT 10 CHECK (min_requests >= 0),
    webhook_url    TEXT NOT NULL DEFAULT '',
    enabled        BOOLEAN NOT NULL DEFAULT true,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE alert_incidents (
    id           BIGSERIAL PRIMARY KEY,
    rule_id      BIGINT NOT NULL REFERENCES alert_rules (id) ON DELETE CASCADE,
    value        DOUBLE PRECISION NOT NULL,
    started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at  TIMESTAMPTZ,
    notify_error TEXT NOT NULL DEFAULT ''
);

CREATE UNIQUE INDEX idx_alert_incidents_active ON alert_incidents (rule_id) WHERE resolved_at IS NULL;
CREATE INDEX idx_alert_incidents_started ON alert_incidents (started_at DESC);
