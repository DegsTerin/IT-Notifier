import { displayLabel } from './config/monitored-environments';
import { Icon } from './Icon';
import { CheckIcon } from './CheckIcon';
import type { Check, Entry, Feed } from './services/use-incidents';

const priority: Record<string, number> = {
  UNAVAILABLE: 0, CRITICAL: 1, DOWN: 1, WARNING: 2, DEGRADED: 2,
};

export function isUnconfirmed(row: Check) {
  return ['UNKNOWN', 'STALE', 'INDIRECT'].includes(row.status);
}

// Public checks have stable keys. The isolated feed only supplies host and name.
function sameCheck(row: Check, item: Check) {
  return row.key ? item.key === row.key : item.host === row.host && item.name === row.name;
}

export function activeEvidence(row: Entry, feed: Feed, stale: boolean) {
  const check = feed.checks.find(item => sameCheck(row, item));
  // Private source outages can be reported without a corresponding service check.
  const lastKnown = stale || (check ? isUnconfirmed(check) : !!row.key);
  return { check, lastKnown };
}

export function byPriority(a: Entry, b: Entry) {
  return (priority[a.status] ?? 3) - (priority[b.status] ?? 3) || a.at - b.at;
}

function elapsed(ms: number) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return minutes + ' min';
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? hours + 'h ' + minutes % 60 + 'm' : Math.floor(hours / 24) + 'd ' + hours % 24 + 'h';
}

const date = (at: number) => new Date(at).toLocaleString('en-GB');

export function TriageRow({ row, feed, stale, active, tone }: {
  row: Entry; feed: Feed; stale: boolean; active: boolean; tone: string;
}) {
  const { check, lastKnown } = active ? activeEvidence(row, feed, stale) : { check: row, lastKnown: stale };
  const awaiting = active && lastKnown;
  const changes = feed.history.filter(item => sameCheck(row, item)).slice(0, 3);
  return <li className="triage-row">
    <details>
      <summary>
        <Icon name="chevron" size={16} />
        <span className="triage-target">
          <strong className="check-name"><CheckIcon row={row} />{displayLabel(row.name)}</strong>
          <span>{displayLabel(row.host)}</span>
        </span>
        <span className={'status-badge ' + (lastKnown ? 'unknown' : tone)}>
          {lastKnown && 'Last '}{row.status}
        </span>
        {active && <time dateTime={new Date(row.at).toISOString()} title={date(row.at)}>
          First seen <strong>{lastKnown ? new Date(row.at).toLocaleDateString('en-GB') : elapsed(feed.at - row.at) + ' ago'}</strong>
        </time>}
      </summary>
      <div className="triage-detail">
        <p>{active ? 'First seen' : 'Checked'} {date(row.at)}</p>
        {awaiting && <p>Awaiting fresh evidence. Current status unknown.</p>}
        {!awaiting && row.detail && <p>{displayLabel(row.detail)}</p>}
        {check && (awaiting || check.detail !== row.detail) && check.detail && <p>{displayLabel(check.detail)}</p>}
        <strong>Recent changes</strong>
        {changes.length ? changes.map(change => <p key={[change.at,change.ordinal].join('/')}>
          {date(change.at)} · {change.status}{change.baseline && ' · First observation'}
        </p>) : <p>No changes recorded for this check.</p>}
      </div>
    </details>
  </li>;
}
