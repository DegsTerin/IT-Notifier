CREATE TABLE IF NOT EXISTS push_notification_preferences
(
    owner_id text PRIMARY KEY,
    critical_enabled boolean NOT NULL DEFAULT true,
    warning_enabled boolean NOT NULL DEFAULT true,
    information_enabled boolean NOT NULL DEFAULT true,
    incident_recovery_enabled boolean NOT NULL DEFAULT true,
    source_health_enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO schema_migrations (migration_key)
VALUES ('006_push_notification_preferences')
ON CONFLICT (migration_key) DO NOTHING;
