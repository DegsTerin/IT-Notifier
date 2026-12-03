CREATE TABLE IF NOT EXISTS monitoring_inventory_state
(
    id smallint PRIMARY KEY CHECK (id = 1),
    is_available boolean NOT NULL DEFAULT false,
    last_attempt_at timestamptz NOT NULL DEFAULT now(),
    last_success_at timestamptz NULL,
    last_error text NULL,
    payload jsonb NOT NULL DEFAULT '{"environments":[]}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO monitoring_inventory_state (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

INSERT INTO schema_migrations (migration_key)
VALUES ('003_monitoring_inventory')
ON CONFLICT (migration_key) DO NOTHING;
