import { randomUUID } from 'node:crypto';
import {
  canonicalResult, prepareEvaluation,
  type CollectionAttempt, type CollectionRequest, type IncidentAdministrator, type IncidentWriter, type InventoryAdministrator,
  type Outcome, type Reconciliation, type Recovery, type Reservation, type TerminalResponse,
} from '@it-notifier/application';
import {
  AuthorityInvalidated, binding, checkApproval, hash, integer, match, targets, type EpochChange, type IncidentHandle, type Witness,
} from './incident-authority.js';
import { transactions, IncidentCommitUnknown, IncidentResolutionPending, type Method, type Call } from './incident-transaction.js';
import { digest, ensure, reason, receipt, reference, resolution, snapshot as parseSnapshot, view as parseView } from './incident-validation.js';

interface EpochAdministrator extends Reconciliation {
  changeEpoch(request: EpochChange): Promise<number>;
}
type Store = (IncidentWriter | IncidentAdministrator | InventoryAdministrator | EpochAdministrator)
  & { shutdown(): Promise<void> };
const duration = (ms: number) => integer(ms,1,2147483647);

export function incidentPersistence(handle: IncidentHandle): Store {
  const b = binding(handle);
  const { authority: a, pending, inventory } = b;
  const canonicalInventory = JSON.stringify(inventory);
  const inventoryVersion = digest(canonicalInventory);
  const view = (data: unknown, id?: string) => parseView(data, id, inventoryVersion);
  const snapshot = (data: unknown, id?: string) => parseSnapshot(data, id, inventory);
  const { run,shutdown,admit,signal } = transactions(b);

  async function resolve(operationId: string, mode: 'ack'|'reject'|'cancel'|'reconcile', w?: Witness) {
    const expected = w ? JSON.stringify([w.actor,w.generation,JSON.parse(w.request)]) : null;
    return run(async call => resolution(await call('reconcile',
      [a.capability,operationId,b.context,mode,expected])),operationId);
  }

  // Persist the intent before starting the business transaction. Only the
  // business transaction writes incident state. Settlement never repeats it.
  const active = new Map<string,{ request:string; work:Promise<unknown> }>();
  async function write<T>(method: Method,args: unknown[],evaluationId: string | undefined,
    execute: (call: Call, replay: () => void) => Promise<T>,change?: EpochChange): Promise<T> {
    // An epoch request has already been synchronously admitted. Retain its
    // identity even if shutdown intervenes before the first checkout.
    if (!change) admit();
    const operationId = match(args[0] as string);
    const key = a.capability+operationId;
    const request = JSON.stringify([method,...args.slice(1)]);
    const existing = active.get(key);
    if (existing) {
      if (existing.request !== request) throw new Error('Conflicting operation.');
      return existing.work as Promise<T>;
    }
    if (pending.has(key)) throw new Error('Reconciliation required.');
    const w: Witness = { operationId,request,context:b.context,actor:a.actor,generation:a.generation,
      capability:a.capability,...(evaluationId ? { evaluationId } : {}),...(change ? { change } : {}) };
    pending.set(key,w);
    const operation = async () => {
      let registered = false;
      let committed = false;
      let replay = false;
      try {
        const phase = await run(async call => {
          const result = await call('intend',[a.capability,operationId,b.context,request]);
          ensure(result === 'registered' || result === 'replay');
          return result;
        },operationId);
        registered = phase === 'registered';
        const result = await run(call => execute(call,() => { replay=true; }),operationId);
        committed = true;
        if (registered) {
          const reply = await resolve(operationId,replay ? 'cancel' : 'ack',w);
          ensure(reply.outcome === (replay ? 'absent' : 'confirmed'));
        }
        pending.delete(key);
        return result;
      } catch (error) {
        if (committed || error instanceof IncidentCommitUnknown) {
          pending.set(key,{ ...w,uncertain:true });
          if (committed) throw new IncidentResolutionPending(operationId,true,error);
          throw error;
        }
        const cause = error as { code?: string; severity?: string; definitive?: boolean } | null;
        const definitive = cause?.severity === 'ERROR' || cause?.definitive ||
          error instanceof AuthorityInvalidated || cause?.code === 'N0201';
        const failurePhase = cause?.code === 'N0201' ? 'generation-conflict' :
          definitive || change?.approved ? 'rejected' : 'revocation-pending-database';
        const failed: Witness = { ...w,uncertain:true,...(change ? { failurePhase } : {}) };
        if (registered) {
          try {
            const reply = await resolve(operationId,'reject',w);
            ensure(reply.outcome === 'rejected');
          } catch (settlement) {
            pending.set(key,failed);
            throw new IncidentResolutionPending(operationId,false,new AggregateError([error,settlement]));
          }
        }
        // Require an independent snapshot before reopening admissions. Only
        // pre-registration outages allow explicit resubmission of a revocation.
        if (change && (registered || change.approved || definitive)) pending.set(key,failed);
        else pending.delete(key);
        throw error;
      }
    };
    const work = operation();
    active.set(key,{request,work});
    try { return await work; }
    finally { active.delete(key); }
  }

  const common = {
    shutdown,
    unresolved(evaluationId?: string) {
      return run(async call => {
        const data = await call('unresolved',[a.capability,evaluationId === undefined ? null : match(evaluationId)]);
        ensure(Array.isArray(data));
        return Object.freeze(data.map(id => match(id)));
      });
    },
    async reconcile(operationId: string): Promise<Outcome> {
      admit();
      const key = a.capability+match(operationId);
      const w = pending.get(key);
      if (w && (!w.uncertain || w.context === b.context)) throw new Error('Independent reconciliation required.');
      const result = await resolve(operationId,'reconcile',w);
      if (result.outcome !== 'conflict' && result.outcome !== 'unknown' && pending.get(key) === w) {
        if (a.capability === 'incident-authorization-admin') {
          const target = result.epoch?.target ?? result.uninitialised;
          ensure(target && (!w?.change || w.change.target === target));
          b.resolved(operationId,target,result.epoch,result.outcome === 'confirmed');
        }
        pending.delete(key);
      }
      return result.outcome;
    },
  };
  if (a.capability === 'incident-authorization-admin') return {
    ...common,
    async changeEpoch(input: EpochChange) {
      const r = Object.freeze({ operationId:input.operationId,target:input.target,expected:input.expected,
        approved:input.approved,actor:input.actor,approvalId:input.approvalId,manifestSha256:input.manifestSha256 });
      checkApproval(r);
      ensure(targets.includes(r.target) && typeof r.approved === 'boolean' && r.actor !== a.actor);
      const args = [match(r.operationId),r.target,integer(r.expected,r.approved ? 0 : 1),r.actor,
        r.approved,r.approvalId,r.manifestSha256];
      admit();
      return b.administer(r,() => write('set_epoch',args,undefined,async call => {
        const result = await call('set_epoch',args);
        ensure(result === r.expected+1);
        return result;
      },r));
    },
  };
  if (a.capability === 'incident-inventory-admin') return {
    ...common,
    materialise() {
      const args = [randomUUID(),canonicalInventory,inventoryVersion];
      return write('materialise',args,undefined,async call => {
        ensure(await call('materialise',args) === inventoryVersion);
        return inventoryVersion;
      });
    },
  };
  if (a.capability === 'incident-abandon') return {
    ...common,
    receipt(operationId) {
      return run(async call => {
        const result = await call('receipt',[match(operationId)]);
        return result === null ? null : receipt(result,operationId,a.actor);
      });
    },
    async abandon(input) {
      const r = { ...input };
      const args = [match(r.operationId),match(r.evaluationId),match(r.reasonCode,reason),
        match(r.approvalReference,reference),integer(r.stateVersion,0)];
      function requireSettled() {
        if ([...pending.values()].some(w => w.evaluationId === r.evaluationId &&
          (w.capability !== a.capability || w.operationId !== r.operationId || w.uncertain))) throw new Error('Reconciliation required.');
      }
      requireSettled();
      return write('abandon',args,r.evaluationId,async call => {
        const result = receipt(await call('abandon',args),r.operationId,a.actor);
        requireSettled();
        ensure(result.evaluationId === r.evaluationId && result.stateVersion === r.stateVersion &&
          result.reasonCode === r.reasonCode && result.approvalReference === r.approvalReference);
        return result;
      });
    },
  };
  ensure(a.capability === 'incident-write');
  const attempts = new WeakSet<CollectionAttempt>();
  const responses = new WeakMap<TerminalResponse,{ attempt: CollectionAttempt; text: string; readings?: string }>();
  const latest = new Map<string,number>();
  function verifyAttempt(t: CollectionAttempt,e: ReturnType<typeof view>) {
    ensure(e.evaluationSequence === t.evaluationSequence && e.evaluatedAt === t.evaluatedAt &&
      e.deadlineAt === t.deadlineAt && e.inventoryVersion === t.inventoryVersion &&
      e.leaseGeneration === t.leaseGeneration && e.authorizationGeneration === t.authorizationGeneration);
  }
  function fence(t: CollectionAttempt) {
    ensure(attempts.has(t) && t.authorizationGeneration === a.generation);
    return [t.evaluationId,t.attemptId,t.ownerId,t.leaseGeneration];
  }
  async function acquire(input: Reservation | Recovery) {
    const r = { ...input };
    const recovering = 'previousGeneration' in r;
    const generation = recovering ? integer(r.previousGeneration)+1 : 1;
    const args = [match(r.attemptId),match(r.evaluationId),match(r.ownerId),duration(r.leaseMs),
      recovering ? r.previousGeneration : duration(r.deadlineMs)];
    const method = recovering ? 'recover' : 'reserve';
    const result = await write(method,args,r.evaluationId,async call => {
      const raw = await call(method,args) as { superseded: boolean };
      const e = view(raw,r.evaluationId);
      ensure(typeof raw.superseded === 'boolean' && e.leaseGeneration === generation &&
        e.authorizationGeneration === a.generation && ['collecting','incomplete','ready'].includes(e.status));
      const attempt = raw.superseded ? null : Object.freeze({ evaluationId:e.evaluationId,
        evaluationSequence:e.evaluationSequence,evaluatedAt:e.evaluatedAt,deadlineAt:e.deadlineAt,
        inventoryVersion:e.inventoryVersion,ownerId:r.ownerId,attemptId:r.attemptId,
        leaseGeneration:generation,authorizationGeneration:a.generation });
      return { generation,leaseUntil:e.leaseUntil,superseded:raw.superseded,attempt };
    });
    if (result.attempt) {
      attempts.add(result.attempt);
      latest.set(r.evaluationId,Math.max(generation,latest.get(r.evaluationId) ?? 0));
    }
    return result;
  }
  function inspect(id?: string) {
    return run(async call => {
      const result = await call('inspect',[id === undefined ? null : match(id)]);
      return result === null ? null : snapshot(result,id);
    });
  }
  return {
    ...common,
    reserve: r => acquire({ evaluationId:r.evaluationId,ownerId:r.ownerId,attemptId:r.attemptId,
      leaseMs:r.leaseMs,deadlineMs:r.deadlineMs }),
    recover: r => acquire({ evaluationId:r.evaluationId,ownerId:r.ownerId,attemptId:r.attemptId,
      leaseMs:r.leaseMs,previousGeneration:r.previousGeneration }),
    inspect: id => inspect(match(id)),
    nextPending: () => inspect(),
    async collect(attempt,source) {
      admit();
      ensure(arguments.length === 2);
      fence(attempt);
      ensure(latest.get(attempt.evaluationId) === attempt.leaseGeneration);
      const request: CollectionRequest = Object.freeze({ ...attempt,sourceId:source,requestId:randomUUID() });
      const response = Object.freeze({ requestId:request.requestId,responseId:randomUUID() });
      const result = await b.execute(request,signal);
      admit();
      ensure(latest.get(attempt.evaluationId) === request.leaseGeneration && result.sourceId === request.sourceId);
      responses.set(response,{ attempt,text:canonicalResult(result,inventory),
        ...(result.readings ? {readings:JSON.stringify(result.readings)} : {}) });
      return response;
    },
    async record(response) {
      const evidence = responses.get(response);
      ensure(evidence);
      const { attempt:t,text } = evidence;
      if (latest.get(t.evaluationId) !== t.leaseGeneration) throw new Error('Stale attempt.');
      const args = [response.responseId,...fence(t),response.requestId,text,digest(text)];
      return write('observe',args,t.evaluationId,async call => {
        const e = view(await call('observe',args,evidence.readings),t.evaluationId);
        verifyAttempt(t,e);
        ensure(['collecting','incomplete'].includes(e.status));
        return e;
      });
    },
    async prepare(t) {
      const args = [randomUUID(),...fence(t)];
      return write('prepare',args,t.evaluationId,async call => {
        const e = view(await call('prepare',args),t.evaluationId);
        verifyAttempt(t,e);
        ensure(['incomplete','ready'].includes(e.status));
        const s = snapshot(await call('inspect',[t.evaluationId]),t.evaluationId);
        ensure(s.evaluation.contentFingerprint === e.contentFingerprint && s.evaluation.status === e.status);
        return e;
      });
    },
    async finalise(t,version,fingerprint) {
      const args = [randomUUID(),...fence(t),integer(version,0),match(fingerprint,hash)];
      const committed = await write('apply',args,t.evaluationId,async (call,replay) => {
        const s = snapshot(await call('inspect',[t.evaluationId]),t.evaluationId);
        ensure(s.evaluation.contentFingerprint === fingerprint);
        const d = prepareEvaluation(s,t,version,a.generation,inventory);
        if (d.disposition === 'replay') { replay(); return d.evaluation; }
        ensure(s.evaluation.status === 'ready' && d.disposition === 'accepted');
        args.push(JSON.stringify(d.nextState),JSON.stringify(d.changes),JSON.stringify(d.events));
        const e = view(await call('apply',args),t.evaluationId);
        verifyAttempt(t,e);
        ensure(e.status === 'committed' && e.stateVersion === version+1 && e.contentFingerprint === fingerprint);
        return e;
      });
      // Late collection and recording require a live generation. A matching
      // finalisation replay still uses the original weakly held attempt.
      latest.delete(t.evaluationId);
      return committed;
    },
  };
}
