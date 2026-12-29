import { expect, it } from 'vitest';
import { initialIncidentState, type IncidentObservationBatch } from '@it-notifier/domain';
import { evaluateIncidents } from '../src/evaluate-incidents.js';
import { validateDecision } from '../src/incident-decision.js';

const source = { sourceId:'prometheus',kind:'checks' } as const;
const identity = { environmentId:'ubuntu-wsl2',targetId:'node-exporter',conditionType:'availability' };
const batch = (status:'CLEAR'|'WARNING'): IncidentObservationBatch => ({ expectedSources:[source],
  observations:[{ ...source,availability:'AVAILABLE',evidence:[{ identity,status }] }] });
const previous = evaluateIncidents(initialIncidentState(),batch('CLEAR'),1).nextState;
const candidate = evaluateIncidents(previous,batch('WARNING'),2);

it.each([
  { nextState:previous }, { changes:[] }, { events:[] },
  ...['version','previousVersion','eventId','openedAt','consolidatedSeverity'].map(k =>
    ({ changes:[{ ...candidate.changes[0],[k]:99 }] })),
  { events:[{ ...candidate.events[0],type:'source.unavailable' }] },
  { events:[...candidate.events,...candidate.events] },
])('rejects inconsistent persisted decisions (%#)', patch => {
  expect(() => validateDecision(previous,batch('WARNING'),2,candidate)).not.toThrow();
  expect(() => validateDecision(previous,batch('WARNING'),2,{ ...candidate,...patch })).toThrow();
  expect(() => validateDecision(previous,batch('CLEAR'),2,candidate)).toThrow();
});
