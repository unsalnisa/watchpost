
CREATE TABLE error_groups (
    id           BIGSERIAL PRIMARY KEY,
    service      TEXT NOT NULL,

    fingerprint  TEXT NOT NULL,

    type         TEXT NOT NULL,
    title        TEXT NOT NULL,
    method       TEXT NOT NULL,
    endpoint     TEXT NOT NULL,

    count        BIGINT NOT NULL,
    first_seen   TIMESTAMPTZ NOT NULL,
    last_seen    TIMESTAMPTZ NOT NULL,
    last_message TEXT NOT NULL,
    last_stack   TEXT NOT NULL DEFAULT '',

    resolved_at  TIMESTAMPTZ,

    UNIQUE (service, fingerprint)
);

CREATE INDEX idx_error_groups_last_seen ON error_groups (last_seen DESC);

ALTER TABLE events
    ADD COLUMN error_group_id BIGINT REFERENCES error_groups (id),
    ADD COLUMN error_message  TEXT;

CREATE INDEX idx_events_error_group
    ON events (error_group_id, occurred_at DESC)
    WHERE error_group_id IS NOT NULL;
