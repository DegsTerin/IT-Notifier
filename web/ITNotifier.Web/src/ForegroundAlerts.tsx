import { alertSubject, notificationImage, type IconTheme } from './services/notification-icons';
import { useEffect } from 'react';
import { Icon } from './Icon';
import type { Entry } from './services/use-incidents';

const alerts = {
  DOWN: { title: 'Service unavailable', colour: 'critical', tone: 'incident.critical' },
  UNAVAILABLE: { title: 'Monitoring source unavailable', colour: 'critical', tone: 'source.unavailable' },
  DEGRADED: { title: 'Service degraded', colour: 'warning', tone: 'incident.warning' },
  UP: { title: 'Service recovered', colour: 'healthy', tone: 'incident.resolved' },
  AVAILABLE: { title: 'Monitoring source recovered', colour: 'healthy', tone: 'source.recovered' },
} as const;

// A partial recovery stays visible but must not displace an audible change.
export function foregroundBatch(changes: Entry[]) {
  const rows = changes.filter(row => !row.baseline && !row.key?.startsWith('ubuntu-hyperv/') && Object.hasOwn(alerts, row.status));
  const quieter = (row: Entry) => row.previousStatus === 'DOWN' && row.status === 'DEGRADED';
  const lead = Object.keys(alerts).map(status => rows.find(row => row.status === status && !quieter(row)))
    .find(Boolean) ?? rows[0];
  if (!lead) return;
  const alert = alerts[lead.status as keyof typeof alerts];
  const escalated = lead.status === 'DOWN' && lead.previousStatus === 'DEGRADED';
  return {
    lead, count: rows.length, colour: alert.colour,
    title: quieter(lead) ? 'Service partially recovered' : alert.title,
    tone: quieter(lead) ? null : escalated ? 'incident.escalated' as const : alert.tone,
  };
}

export type ForegroundBatch = NonNullable<ReturnType<typeof foregroundBatch>>;

export function ForegroundAlerts({ batch, dismiss, navigate, resume, failed, theme }: {
  batch: ForegroundBatch;
  dismiss: () => void;
  navigate: (page: 'history' | 'alerts') => void;
  resume?: () => void;
  failed: boolean;
  theme: IconTheme;
}) {
  useEffect(() => {
    const timer = window.setTimeout(dismiss, 10_000);
    const hide = () => { if (document.hidden) dismiss(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [dismiss, batch]);

  const subject = alertSubject(batch.lead);
  const history = batch.colour === 'healthy' || batch.count > 1;
  return <aside className="foreground-alert" data-tone={batch.colour} aria-label="Monitoring update">
    <img src={import.meta.env.BASE_URL + (subject ? notificationImage(subject.brand,theme) : 'pwa-192x192.png')} alt="" width="38" height="38"/>
    <div>
      <div role="status" aria-atomic="true">
        <strong>{subject && subject.label+' · '}{batch.title}</strong>
        <p>{batch.count > 1 ? batch.count + ' monitoring changes' : 'Monitoring update'} · {new Date(batch.lead.at).toLocaleTimeString('en-GB')}</p>
        {failed && <p>System notification unavailable. Check Preferences.</p>}
      </div>
      <button onClick={() => { dismiss(); navigate(history ? 'history' : 'alerts'); }}>
        {history ? 'View history' : 'View alerts'}
      </button>
      {resume && <button onClick={resume}>Resume sound</button>}
    </div>
    <button aria-label="Dismiss monitoring update" onClick={dismiss}><Icon name="close" size={18}/></button>
  </aside>;
}
