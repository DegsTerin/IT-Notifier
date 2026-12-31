import { isStatusPreview } from './services/monitoring-client';
import { activeEvidence, byPriority, isUnconfirmed, TriageRow } from './TriageRow';
import { Icon } from './Icon';
import { CheckIcon } from './CheckIcon';
import { displayLabel } from './config/monitored-environments';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { privateFeed, type Check, type Entry, type Feed, type useIncidents } from './services/use-incidents';

const tones:Record<string,string> = {
  CRITICAL:'critical', DOWN:'critical', UNAVAILABLE:'critical', ESCALATED:'critical',
  WARNING:'warning', PENDING:'warning', DEGRADED:'warning', OPENED:'warning',
  AVAILABLE:'healthy', CLEAR:'healthy', UP:'healthy', RESOLVED:'healthy', RECOVERED:'healthy',
};
const date = (at:number) => new Date(at).toLocaleString('en-GB');
function ActivityRow({ row, lastKnown }: { row: Entry; lastKnown: boolean }) {
  const tone = lastKnown ? 'unknown' : tones[row.status] ?? 'unknown';
  const icon = tone === 'healthy' ? 'up' : tone === 'critical' ? 'down' : 'alert';
  const at = new Date(row.at);
  const today = at.toDateString() === new Date().toDateString();
  return <li className="activity-row">
    <span className={`event-symbol ${tone}`}><CheckIcon row={row} fallback={<Icon name={icon} size={20} />} /></span>
    <div><strong>{displayLabel(row.name)}</strong><span>{displayLabel(row.host)}
      {lastKnown && <><br />Awaiting fresh evidence.</>}
    </span></div>
    <span className={`status-badge ${tone}`}>{lastKnown && 'Last '}{row.status}</span>
    <time dateTime={at.toISOString()} title={date(row.at)}>
      <Icon name="clock" size={15} />
      {today ? at.toLocaleTimeString('en-GB') : at.toLocaleString('en-GB', { dateStyle:'short', timeStyle:'short' })}
    </time>
  </li>;
}

function Row({row, lastKnown=false}:{row:Entry|Check; lastKnown?:boolean}) {
  const tone = lastKnown ? 'unknown' : tones[row.status] ?? 'unknown';
  return <li>
    <div><strong className="check-name"><CheckIcon row={row} />{displayLabel(row.name)}</strong><span>{displayLabel(row.host)}</span>
      {lastKnown ? <small>Awaiting fresh evidence. Current status unknown.</small> : row.detail && <small>{row.detail}</small>}</div>
    <div><span className={'status-badge '+tone}>{lastKnown && 'Last '}{row.status}</span>
      {'at' in row && <time dateTime={new Date(row.at).toISOString()}>{date(row.at)}</time>}
      {'baseline' in row && row.baseline && <small>First observation</small>}
      {'sequence' in row && <small>Cycle #{row.sequence} · {row.event ? 'Outbox' : 'Silent'}</small>}</div>
  </li>;
}

// Measure four complete rows, including wrapped service names on narrow displays.
// Only the list scrolls, so the heading and view controls stay in place.
function ActivityList({label, children}: {label:string; children:ReactNode[]}) {
  const list = useRef<HTMLUListElement>(null);
  const scrollable = children.length > 4;
  useLayoutEffect(() => {
    const element = list.current;
    if (!element || !scrollable) return;
    const rows = Array.from(element.children).slice(0,4).map(row => row.querySelector('summary') ?? row);
    const measure = () => {
      const height = rows.reduce((sum,row) => sum + row.getBoundingClientRect().height, 0);
      if (height) element.style.maxHeight = Math.ceil(height) + 'px';
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    rows.forEach(row => observer?.observe(row));
    return () => {
      observer?.disconnect();
      element.style.removeProperty('max-height');
    };
  }, [children,scrollable]);
  return <ul ref={list} className="activity-list" aria-label={label}
    tabIndex={scrollable ? 0 : undefined}>{children}</ul>;
}

function LogRow({cycle}:{cycle:Feed['log'][number]}) {
  return <li className="activity-log">
    <details>
      <summary>
        <Icon name="chevron" size={16} />
        <span><strong>{privateFeed ? 'Cycle #'+cycle.sequence : 'Collection log'}</strong>
          <time dateTime={new Date(cycle.at).toISOString()}>{date(cycle.at)}</time>
          <small>{cycle.summary} · {cycle.unknown} inconclusive</small>
        </span>
      </summary>
      {cycle.records?.map(record => <small key={record}>{displayLabel(record)}</small>)}
    </details>
  </li>;
}

type Incidents = ReturnType<typeof useIncidents>;
function OverviewPanel({incidents, history, open, triage}: {incidents:Incidents; history:boolean; open:()=>void; triage:boolean}) {
  const {feed, failed, stale, stored, notifications} = incidents;
  const [view, setView] = useState(history ? 'Incidents' : 'Alerts');
  const title = history ? 'Recent incident activity' : 'Active alerts';
  const options = history ? ['Incidents','Notifications','Logs']
    : triage ? ['Alerts','Unconfirmed','Latest checks'] : ['Alerts','Latest checks'];
  const checks = view === 'Latest checks' || view === 'Unconfirmed';
  function records(feed: Feed) {
    if (view === 'Notifications') return notifications;
    if (checks) {
      const rows = view === 'Unconfirmed' ? feed.checks.filter(isUnconfirmed) : feed.checks;
      return rows.map(row => ({...row,at:feed.at}));
    }
    if (history) return feed.history;
    return triage ? feed.active.slice().sort(byPriority) : feed.active;
  }
  const items = view === 'Logs' ? feed?.log.map(cycle => <LogRow key={cycle.sequence} cycle={cycle}/>)
    : feed && records(feed).map((row:Entry) => {
      const key = [row.key ?? row.host,row.name,row.ordinal,checks ? '' : row.at].join('/');
      return triage
        ? <TriageRow key={key} row={row} feed={feed} active={view==='Alerts'} stale={stale} tone={tones[row.status] ?? 'unknown'} />
        : <ActivityRow key={key} row={row} lastKnown={view === 'Alerts' && activeEvidence(row, feed, stale).lastKnown}/>;
    });
  const empty = !feed ? failed ? 'Private incident service unavailable.' : 'Waiting for monitoring data.'
    : view === 'Logs' ? 'No collection cycles recorded yet.'
    : view === 'Notifications' ? privateFeed ? 'No notification events in the Outbox.' : 'No alert notifications recorded on this page.'
    : view === 'Unconfirmed' ? stale ? 'Current state unknown.' : 'No inconclusive checks.'
    : view === 'Latest checks' ? 'No checks available.' : history ? 'No changes recorded yet.'
    : stale ? 'Current state unknown.' : 'No confirmed alerts.';

  return <article className="detail-panel data-panel incident-panel">
    <header><h2>
      <Icon name={history ? 'history' : 'alerts'} size={22} />{title}
      {!history && feed && !stale && <span className={feed.active.length ? 'critical' : 'unknown'}>{feed.active.length}</span>}
    </h2>
      <button className="secondary-button" onClick={open}>View {history?'history':'alerts'} <span>→</span></button>
    </header>
    <div className="activity-views" role="group" aria-label={title+' views'}>
      {options.map(option => <button key={option} aria-pressed={view===option} onClick={()=>setView(option)}>{option}</button>)}
    </div>
    {isStatusPreview() && feed && !stored && <p className="incident-note outdated">Browser storage unavailable · this window only</p>}
    {feed && stale && <p className="incident-note outdated">Updates unavailable · last known {date(feed.at)}</p>}
    {view==='Notifications' && !!items?.length && <p className="incident-note">
      {privateFeed ? 'Outbox events · delivery unconfirmed' : 'Alert requests accepted by this browser'}
    </p>}
    {items?.length ? <ActivityList key={view} label={view}>{items}</ActivityList>
      : <p className="incident-empty">{empty}</p>}
  </article>;
}

export function IncidentPanel({incidents,history=false,open,triage=false}:{
  incidents:Incidents; history?:boolean; open?:()=>void; triage?:boolean;
}) {
  const {feed,failed,stale,stored} = incidents;
  const [filter,setFilter] = useState('');
  if (open) return <OverviewPanel incidents={incidents} history={history} open={open} triage={triage}/>;
  const rows = (history ? feed?.history : feed?.active) ?? [];
  const term = filter.trim().toLowerCase();
  const matches = (text:string) => displayLabel(text).toLowerCase().includes(term);
  const search = (r:Check) => matches([r.name,r.host,r.status,r.detail].join(' '));
  const items = rows.filter(search);
  const cycles = history ? feed?.log.flatMap(cycle => {
    const records = cycle.records?.filter(matches);
    if (records?.length) return [{...cycle,records}];
    return matches([privateFeed ? '#'+cycle.sequence : '',cycle.summary,date(cycle.at)].join(' ')) ? [cycle] : [];
  }) : undefined;
  const title = history ? 'Incident timeline' : privateFeed ? 'Current incidents' : 'Current service and source alerts';
  return <article className="detail-panel data-panel incident-panel">
    <header><div><h2>{title}</h2><p>{privateFeed
      ? history ? 'Recorded changes · latest 100' : 'Confirmed incidents and source outages'
      : history ? 'Observed changes · latest 100 on this browser' : 'Direct checks and monitoring sources'}</p></div>
    </header>
    {isStatusPreview() && feed && !stored && <p className="incident-note outdated">Browser storage unavailable · this window only</p>}
    {feed && <p className={'incident-note'+(stale?' outdated':'')}>{stale?'Updates unavailable · last known':'Checked'} {date(feed.at)}
      {!history && <> · {rows.length} {privateFeed ? 'active' : 'flagged'}</>}</p>}
    {feed && <input className="incident-search" type="search" aria-label="Filter records"
      placeholder="Filter by host, check or status" value={filter} onChange={e=>setFilter(e.target.value)}/>}
    {items.length ? <ul className="incident-list">{items.map(row => {
      const key = [row.host,row.name,row.at,row.ordinal].join('/');
      return <Row key={key} row={row} lastKnown={!history && !!feed && activeEvidence(row, feed, stale).lastKnown}/>;
    })}</ul> :
      <p className="incident-empty">{!feed ? failed ? 'Private incident service unavailable.' : 'Waiting for monitoring data.'
        : filter ? history ? 'No matching changes.' : 'No matching active alerts.' : history ? 'No changes recorded yet.' : stale ? 'Current state unknown.'
          : 'No confirmed alerts.'}</p>}
    {feed && (history ? feed.log.length>0 && <>
      <h3>Collection log</h3>
      {!cycles?.length && <p className="incident-empty">No matching collection cycles.</p>}
      <ul className="incident-list cycle-log">{cycles?.map(l=>
        <li key={l.sequence}><div><details><summary>{privateFeed ? 'Cycle #'+l.sequence : 'View checks'} · {date(l.at)}</summary>
            {l.records?.map(record => <small key={record}>{displayLabel(record)}</small>)}</details><small>{l.summary}</small></div>
          <div><small>{l.unknown} inconclusive checks</small></div></li>)}</ul>
    </> : <>
      <h3>Latest checks</h3>
      <ul className="incident-list">{feed.checks.filter(search).map(c=><Row key={c.host+'/'+c.name} row={c}/>)}</ul>
    </>)}
  </article>;
}
