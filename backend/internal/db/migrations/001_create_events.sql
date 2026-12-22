CREATE TABLE events (
    id           BIGSERIAL PRIMARY KEY,

    service      TEXT NOT NULL,
    method       TEXT NOT NULL,
    endpoint     TEXT NOT NULL,

    status_code  SMALLINT NOT NULL CHECK (status_code BETWEEN 100 AND 599),
    duration_ms  DOUBLE PRECISION NOT NULL CHECK (duration_ms >= 0),

    occurred_at  TIMESTAMPTZ NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_events_service_endpoint_time
    ON events (service, endpoint, occurred_at DESC);

CREATE INDEX idx_events_occurred_at ON events (occurred_at DESC);
