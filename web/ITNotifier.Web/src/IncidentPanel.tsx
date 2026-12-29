import { useState } from 'react';
import { privateFeed, type Check, type Entry, type useIncidents } from './services/use-incidents';

const tones:Record<string,string> = {
  CRITICAL:'critical', DOWN:'critical', UNAVAILABLE:'critical', ESCALATED:'critical',
  WARNING:'warning', PENDING:'warning', DEGRADED:'warning', OPENED:'warning',
  CLEAR:'healthy', UP:'healthy', RESOLVED:'healthy', RECOVERED:'healthy',
};
const date = (at:number) => new Date(at).toLocaleString('en-GB');
function Row({row}:{row:Entry|Check}) {
  return <li>
    <div><strong>{row.name}</strong><span>{row.host}</span>
      {row.detail && <small>{row.detail}</small>}</div>
    <div><span className={'status-badge '+(tones[row.status] ?? 'unknown')}>{row.status}</span>
      {'at' in row && <time dateTime={new Date(row.at).toISOString()}>{date(row.at)}</time>}
      {'sequence' in row && <small>Cycle #{row.sequence} · {row.event ? 'Outbox' : 'Silent'}</small>}</div>
  </li>;
}

export function IncidentPanel({incidents,history=false,open}:{
  incidents:ReturnType<typeof useIncidents>; history?:boolean; open?:()=>void;
}) {
  const {feed,failed,stale} = incidents;
  const [filter,setFilter] = useState('');
  const rows = (history ? feed?.history : feed?.active) ?? [];
  const search = (r:Check) => [r.name,r.host,r.status,r.detail].join(' ').toLowerCase().includes(filter.trim().toLowerCase());
  const items = open ? rows.slice(0,4) : rows.filter(search);
  const title = history ? open ? 'Recent incident activity' : 'Incident timeline' : open ? 'Active alerts' : 'Current incidents';
  return <article className="detail-panel data-panel incident-panel">
    <header><div><h2>{title}</h2><p>{privateFeed
      ? history ? 'Recorded changes · latest 100' : 'Confirmed incidents and source outages'
      : 'Direct checks · status changes in this window only'}</p></div>
      {open && <button className="secondary-button" onClick={open}>View {history?'history':'alerts'} <span>→</span></button>}
    </header>
    {feed && <p className={'incident-note'+(stale?' outdated':'')}>{stale?'Updates unavailable · last known':'Checked'} {date(feed.at)}
      {!history && <> · {rows.length} {privateFeed ? 'active' : 'flagged'}</>}</p>}
    {!open && feed && <input className="incident-search" type="search" aria-label="Filter records"
      placeholder="Filter by host, check or status" value={filter} onChange={e=>setFilter(e.target.value)}/>}
    {items.length ? <ul className="incident-list">{items.map(row=>
      <Row key={[row.host,row.name,row.at,row.ordinal].join('/')} row={row}/>)}</ul> :
      <p className="incident-empty">{!feed ? failed ? 'Private incident service unavailable.' : 'Waiting for monitoring data.'
        : filter ? history ? 'No matching changes.' : 'No matching active alerts.' : history ? 'No changes recorded yet.' : stale ? 'Current state unknown.'
          : 'No confirmed alerts.'}</p>}
    {!open && feed && (history ? feed.log.length>0 && <>
      <h3>Collection log</h3>
      <ul className="incident-list">{feed.log.filter(l=>('#'+l.sequence+' '+l.summary+' '+l.records?.join(' ')).toLowerCase().includes(filter.trim().toLowerCase())).map(l=>
        <li key={l.sequence}><div><details><summary>Cycle #{l.sequence}</summary>
            {l.records?.map(record => <small key={record}>{record}</small>)}</details><small>{l.summary}</small></div>
          <div><time>{date(l.at)}</time><small>{l.unknown} inconclusive checks</small></div></li>)}</ul>
    </> : <>
      <h3>Latest checks</h3>
      <ul className="incident-list">{feed.checks.filter(search).map(c=><Row key={c.host+'/'+c.name} row={c}/>)}</ul>
    </>)}
  </article>;
}
