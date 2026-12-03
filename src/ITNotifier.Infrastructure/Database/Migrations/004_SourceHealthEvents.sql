CREATE TABLE IF NOT EXISTS source_health_events
(
    event_key varchar(64) PRIMARY KEY,
    source_name text NOT NULL,
    transition text NOT NULL CHECK (transition IN ('Unavailable', 'Recovered')),
    severity text NOT NULL,
    message text NOT NULL,
    occurred_at timestamptz NOT NULL,
    inserted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_source_health_events_occurred_at
    ON source_health_events (occurred_at DESC);

CREATE INDEX IF NOT EXISTS ix_source_health_events_source_occurred_at
    ON source_health_events (source_name, occurred_at DESC);

INSERT INTO schema_migrations (migration_key)
VALUES ('004_source_health_events')
ON CONFLICT (migration_key) DO NOTHING;
