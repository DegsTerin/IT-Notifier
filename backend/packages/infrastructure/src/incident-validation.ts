import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  type Inventory, canonicalContent, canonicalInventory, canonicalResult, incidentInventory,
  type AbandonmentReceipt, type EvaluationSnapshot, type EvaluationView,
} from '@it-notifier/application';
import { hash, integer, match, type EpochSnapshot, checkApproval, targets } from './incident-authority.js';

export function digest(text: string) { return createHash('sha256').update(text,'utf8').digest('hex'); }
export const inventoryVersion = digest(canonicalInventory);
export const reason = /^[A-Z][A-Z0-9_]{0,63}$/;
export const reference = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
export function ensure(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid incident data.');
}

export function view(data: unknown, id?: string, version = inventoryVersion) {
  const e = data as EvaluationView;
  match(e.evaluationId);
  ensure((id === undefined || id === e.evaluationId) && e.inventoryVersion === version &&
    ['collecting','incomplete','ready','committed','abandoned','rejected'].includes(e.status) &&
    !('ownerId' in e) && !('attemptId' in e));
  for (const n of [e.evaluationSequence,e.evaluatedAt,e.deadlineAt,e.leaseUntil,
    e.leaseGeneration,e.authorizationGeneration]) integer(n);
  if (e.status === 'committed') integer(e.stateVersion!,1,e.evaluationSequence);
  else ensure(e.stateVersion === null);
  if (e.status === 'ready' || e.status === 'committed') match(e.contentFingerprint!,hash);
  else ensure(e.contentFingerprint === null);
  return e;
}

export function snapshot(data: unknown, id?: string, inventory: Inventory = incidentInventory) {
  const s = data as EvaluationSnapshot;
  const e = view(s.evaluation,id,digest(JSON.stringify(inventory)));
  integer(s.now);
  integer(s.cursor,0);
  integer(s.stateVersion,0,s.cursor);
  ensure(Array.isArray(s.skipped) && Array.isArray(s.results));
  if (e.status === 'committed') {
    ensure(e.evaluationSequence <= s.cursor && e.stateVersion! <= s.stateVersion);
  } else if (e.status !== 'abandoned' && e.status !== 'rejected') {
    ensure(e.evaluationSequence > s.cursor);
  }
  let last = s.cursor;
  for (const skip of s.skipped) {
    integer(skip.sequence,last+1,e.evaluationSequence-1);
    ensure(['rejected','abandoned'].includes(skip.status));
    last = skip.sequence;
  }
  const seen = new Set<string>();
  for (const r of s.results) {
    ensure(!seen.has(r.sourceId) && isDeepStrictEqual(JSON.parse(canonicalResult(r,inventory)),r));
    seen.add(r.sourceId);
    if (r.outcome === 'MISSING') ensure(e.contentFingerprint !== null && s.now >= e.deadlineAt);
  }
  if (e.contentFingerprint !== null) ensure(digest(canonicalContent(s.results,inventory)) === e.contentFingerprint);
  const state = s.state;
  ensure(Array.isArray(state.active) && Array.isArray(state.sources));
  if (s.stateVersion === 0) ensure(s.cursor === 0 && state.lastEvaluatedAt === null &&
    !state.active.length && !state.sources.length);
  else integer(state.lastEvaluatedAt!);
  if (e.status === 'committed' && e.evaluationSequence === s.cursor) {
    ensure(e.stateVersion === s.stateVersion && state.lastEvaluatedAt === e.evaluatedAt);
  }
  if (e.evaluationSequence > s.cursor) ensure(e.evaluatedAt > (state.lastEvaluatedAt ?? 0));
  const active = new Map<string,string>();
  let previous = '';
  for (const source of state.sources) {
    ensure(source.kind === 'checks' && source.sourceId > previous &&
      incidentInventory.sources.some(x => x.sourceId === source.sourceId) && Array.isArray(source.conditions));
    previous = source.sourceId;
    if (source.unavailableSince !== null) integer(source.unavailableSince,1,state.lastEvaluatedAt!);
    let before = '';
    for (const { identity,sourceSeverity } of source.conditions) {
      const key = JSON.stringify([identity.environmentId,identity.targetId]);
      ensure(key > before && inventory.catalogue.some(d => d.source === source.sourceId &&
        d.coverage === 'DIRECT' && isDeepStrictEqual(identity,
          {environmentId:d.environment,targetId:d.id,conditionType:'availability'})));
      before = key;
      if (sourceSeverity !== null) {
        ensure(['WARNING','CRITICAL'].includes(sourceSeverity));
        active.set(key,sourceSeverity);
      }
    }
  }
  previous = '';
  for (const item of state.active) {
    const { environmentId,targetId } = item.identity;
    const key = JSON.stringify([environmentId,targetId]);
    ensure(key > previous && isDeepStrictEqual(item.identity,{ environmentId,targetId,conditionType:'availability' }) &&
      active.has(key) && active.get(key) === item.consolidatedSeverity);
    previous = key;
    active.delete(key);
    integer(item.version,1,s.stateVersion);
    integer(item.openedAt,1,state.lastEvaluatedAt!);
  }
  ensure(!active.size);
  return s;
}

export function receipt(data: unknown, operationId: string, actor: string) {
  const r = data as AbandonmentReceipt;
  ensure(r.actor === actor && r.operationId === operationId);
  match(r.evaluationId);
  integer(r.authorizationGeneration);
  integer(r.abandonedAt);
  integer(r.stateVersion,0);
  match(r.reasonCode,reason);
  match(r.approvalReference,reference);
  return r;
}

export function resolution(raw: unknown) {
  const value = raw as { outcome: import('@it-notifier/application').Outcome; epoch?: EpochSnapshot; uninitialised?: EpochSnapshot['target'] };
  ensure(['confirmed','absent','superseded','conflict','unknown','rejected'].includes(value.outcome));
  if (value.uninitialised !== undefined) ensure(targets.includes(value.uninitialised) && !value.epoch);
  if (value.epoch !== undefined) {
    const e = value.epoch;
    ensure(targets.includes(e.target) && typeof e.approved === 'boolean');
    checkApproval(e);
    integer(e.generation);
  }
  return value;
}
