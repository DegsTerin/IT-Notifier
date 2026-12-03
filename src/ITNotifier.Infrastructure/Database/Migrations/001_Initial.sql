CREATE TABLE IF NOT EXISTS schema_migrations
(
    migration_key text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alert_processing_state
(
    id smallint PRIMARY KEY CHECK (id = 1),
    payload jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO alert_processing_state (id, payload)
VALUES (1, '{"sourceAlerts":[],"baselinedSources":[]}'::jsonb)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS incident_transitions
(
    event_key varchar(64) PRIMARY KEY,
    fingerprint text NOT NULL,
    source text NOT NULL,
    title text NOT NULL,
    severity text NOT NULL,
    transition text NOT NULL,
    host text NOT NULL,
    summary text NOT NULL,
    starts_at timestamptz NOT NULL,
    occurred_at timestamptz NOT NULL,
    inserted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_incident_transitions_occurred_at
    ON incident_transitions (occurred_at DESC);

CREATE INDEX IF NOT EXISTS ix_incident_transitions_fingerprint_occurred_at
    ON incident_transitions (fingerprint, occurred_at DESC);

INSERT INTO schema_migrations (migration_key)
VALUES ('001_initial')
ON CONFLICT (migration_key) DO NOTHING;
