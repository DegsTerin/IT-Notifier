CREATE TABLE IF NOT EXISTS push_subscriptions
(
    subscription_id uuid PRIMARY KEY,
    owner_id text NOT NULL,
    endpoint_hash varchar(64) NOT NULL UNIQUE,
    endpoint_ciphertext text NOT NULL,
    p256dh_ciphertext text NOT NULL,
    auth_ciphertext text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    last_success_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS ix_push_subscriptions_owner
    ON push_subscriptions (owner_id);

CREATE TABLE IF NOT EXISTS notification_outbox
(
    outbox_id uuid PRIMARY KEY,
    event_key varchar(64) NOT NULL UNIQUE,
    event_type text NOT NULL,
    severity text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    target_url text NOT NULL,
    occurred_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expanded_at timestamptz NULL,
    dispatched_at timestamptz NULL,
    last_error text NULL
);

CREATE INDEX IF NOT EXISTS ix_notification_outbox_pending
    ON notification_outbox (created_at)
    WHERE expanded_at IS NULL;

CREATE TABLE IF NOT EXISTS notification_deliveries
(
    delivery_id uuid PRIMARY KEY,
    outbox_id uuid NOT NULL REFERENCES notification_outbox(outbox_id) ON DELETE CASCADE,
    subscription_id uuid NOT NULL REFERENCES push_subscriptions(subscription_id) ON DELETE CASCADE,
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    lease_until timestamptz NULL,
    completed_at timestamptz NULL,
    failed_at timestamptz NULL,
    last_error text NULL,
    UNIQUE (outbox_id, subscription_id)
);

CREATE INDEX IF NOT EXISTS ix_notification_deliveries_pending
    ON notification_deliveries (next_attempt_at)
    WHERE completed_at IS NULL;

INSERT INTO schema_migrations (migration_key)
VALUES ('005_web_push_notifications')
ON CONFLICT (migration_key) DO NOTHING;
