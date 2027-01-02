-- Candidate for a separate, protected installation. No automated migration or grants.
BEGIN;
CREATE SCHEMA notifier_alerts;
REVOKE ALL ON SCHEMA notifier_alerts FROM PUBLIC;
CREATE TABLE notifier_alerts.checkpoint (
  scope text PRIMARY KEY, state jsonb NOT NULL, committed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notifier_alerts.history (
  scope text NOT NULL, at_ms bigint NOT NULL, changes jsonb NOT NULL, PRIMARY KEY(scope,at_ms)
);
CREATE TABLE notifier_alerts.outbox (
  scope text NOT NULL, event_id text NOT NULL, payload jsonb NOT NULL, icon text,
  PRIMARY KEY(scope,event_id)
);
CREATE TABLE notifier_alerts.delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL, event_id text NOT NULL, owner_id text NOT NULL, device_id uuid NOT NULL,
  generation bigint NOT NULL CHECK (generation>0), event_at bigint NOT NULL CHECK (event_at>0),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN
    ('queued','sending','accepted','failed','expired','cancelled','configuration','uncertain')),
  attempts int NOT NULL DEFAULT 0, token uuid, available_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
  accepted_at timestamptz, received_at timestamptz, requested_at timestamptz, clicked_at timestamptz,
  UNIQUE(scope,event_id,device_id),
  FOREIGN KEY(scope,event_id) REFERENCES notifier_alerts.outbox(scope,event_id)
);
CREATE INDEX device_alert_history ON notifier_alerts.delivery
  (scope,owner_id,device_id,generation,event_at DESC,id DESC) WHERE state<>'cancelled';
CREATE INDEX pending_alerts ON notifier_alerts.delivery(scope,available_at) WHERE state IN ('queued','sending');
COMMIT;
