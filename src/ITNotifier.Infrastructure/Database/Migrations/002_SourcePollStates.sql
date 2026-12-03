CREATE TABLE IF NOT EXISTS monitoring_source_states
(
    source_name text PRIMARY KEY,
    is_available boolean NOT NULL,
    last_attempt_at timestamptz NOT NULL,
    last_success_at timestamptz NULL,
    last_error text NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_monitoring_source_states_availability
    ON monitoring_source_states (is_available, source_name);

INSERT INTO schema_migrations (migration_key)
VALUES ('002_source_poll_states')
ON CONFLICT (migration_key) DO NOTHING;
