import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Pool } from 'pg';
import { expect, expectTypeOf, it, vi } from 'vitest';
import { canonicalContent, incidentInventory } from '@it-notifier/application';
import { initialIncidentState } from '@it-notifier/domain';
import {
  AuthorityInvalidated, IncidentCommitUnknown, IncidentRejected, incidentPersistence,
  isolatedIncidentContext, type IncidentAuthority,
} from '../src/index.js';
import { digest, inventoryVersion } from '../src/incident-validation.js';

const limits = { connectMs:200,statementMs:100,queryMs:250,transactionMs:500,shutdownMs:500 };
const context = (script: Parameters<typeof isolatedIncidentContext>[2] = []) =>
  isolatedIncidentContext('isolated-test',limits,script);
const authority: IncidentAuthority = {
  actor:'n02_test_writer',scopeId:'lab',capability:'incident-write',namespace:'synthetic',generation:4,
  database:'it_notifier_test_n02_unit',port:55432,clusterId:'123',revision:'c'.repeat(40),
  manifestSha256:'a'.repeat(64),approvalId:randomUUID(),validFrom:1,validUntil:Number.MAX_SAFE_INTEGER,
};
const reservation = { evaluationId:randomUUID(),ownerId:randomUUID(),attemptId:randomUUID(),leaseMs:100,deadlineMs:50 };
const { evaluationId } = reservation;
const abandon = { evaluationId,operationId:randomUUID(),stateVersion:0,reasonCode:'OWNER_LOST',approvalReference:'CHANGE-7' };
const pending = {
  evaluationId,status:'collecting',authorizationGeneration:4,leaseGeneration:1,leaseUntil:200,deadlineAt:150,
  evaluationSequence:1,evaluatedAt:100,contentFingerprint:null,inventoryVersion,stateVersion:null,
};
const reserved = { ...pending,superseded:false };
const results = incidentInventory.sources.map(({ sourceId }) => ({ sourceId,outcome:'MISSING' } as const));
const fp = digest(canonicalContent(results));
const ready = { ...pending,status:'ready',contentFingerprint:fp };
const applied = { ...ready,status:'committed',stateVersion:1 };
const snap = { evaluation:ready,results,cursor:0,stateVersion:0,state:initialIncidentState(),now:150,skipped:[] };

type Handler = (step: string, args: unknown[]) => unknown;
function fixture(answer: Handler, access = authority, ctx = context(), coordination?: Handler) {
  const steps: string[] = [];
  const events = new EventEmitter();
  const release = vi.fn();
  let phase = '';
  const query = vi.fn(async (sql: string, args: unknown[] = []) => {
    const step = sql.match(/^SELECT "synthetic"\.incident_(\w+)\(/)?.[1] ??
      (sql.startsWith('SELECT set_config') ? 'identity' : sql);
    if (step.startsWith('BEGIN')) phase = '';
    if (step === 'intend') phase = 'INTENT_';
    if (step === 'reconcile') phase = 'SETTLE_';
    const event = step === 'COMMIT' ? phase+step : step;
    steps.push(event);
    let result: unknown;
    if (coordination && ['intend','unresolved','reconcile'].includes(step)) result = await coordination(step,args);
    else if (step === 'intend') result = 'registered';
    else if (step === 'reconcile' && args[7] !== 'reconcile') {
      result = { outcome:args[7] === 'ack' ? 'confirmed' : args[7] === 'reject' ? 'rejected' : 'absent' };
    } else {
      result = await answer(event,args);
      if (step === 'reconcile' && typeof result === 'string') result = { outcome:result };
    }
    const identity = { actor:access.actor,principal:access.actor,port:access.port,db:access.database,
      host:'127.0.0.1',cluster:access.clusterId };
    return { command:step === 'COMMIT' && result === 'ROLLBACK' ? 'ROLLBACK' : sql.split(' ')[0]!,
      rows:[step === 'identity' ? { ...identity,...(result as object) } : { result }] };
  });
  const pool = { connect:vi.fn(async () => Object.assign(events,{ query,release })) };
  const current = vi.fn(() => access);
  const handle = ctx.bind(pool,access,current);
  const store = incidentPersistence(handle);
  return { steps,pool,query,release,events,current,store,handle,ctx };
}
function writer(answer: Handler,ctx = context()) {
  const f = fixture(answer,authority,ctx);
  if (!('reserve' in f.store)) throw new Error();
  return { ...f,store:f.store };
}
const admin = { ...authority,actor:'n02_test_admin',capability:'incident-abandon' } as const;
const authAdmin = { ...authority,actor:'n02_test_epoch',capability:'incident-authorization-admin' } as const;
const begin = 'BEGIN ISOLATION LEVEL READ COMMITTED';

it('accepts pg-compatible checkouts and exposes no raw SQL', () => {
  expectTypeOf<Pool>().toExtend<Parameters<ReturnType<typeof context>['bind']>[0]>();
  expect(Object.keys(writer(() => null).store).sort()).toEqual(
    ['collect','finalise','inspect','nextPending','prepare','reconcile','record','recover','reserve','shutdown','unresolved']);
  expect(() => incidentPersistence({ context:randomUUID() })).toThrow(AuthorityInvalidated);
});

it('locks, computes and writes the whole decision on one checkout', async () => {
  const f = writer((step,args) => {
    if (step === 'reserve') return reserved;
    if (step === 'inspect') return snap;
    if (step === 'prepare') return ready;
    if (step === 'apply') {
      expect(args.slice(-3)).toEqual([JSON.stringify({ ...initialIncidentState(),lastEvaluatedAt:100 }),'[]','[]']);
      return applied;
    }
  });
  const { attempt } = await f.store.reserve(reservation);
  expect(await f.store.prepare(attempt!)).toEqual(ready);
  expect(await f.store.finalise(attempt!,0,fp)).toEqual(applied);
  expect(f.steps.slice(-13)).toEqual([begin,'identity','intend','INTENT_COMMIT',
    begin,'identity','inspect','apply','COMMIT',begin,'identity','reconcile','SETTLE_COMMIT']);
  expect(f.pool.connect).toHaveBeenCalledTimes(9);
  expect(f.release.mock.calls).toEqual(Array(9).fill([false]));
});

it('retires collection and delayed evidence after commit while preserving finalisation replay', async () => {
  let committed = false;
  const f = writer(step => {
    if (step === 'reserve') return reserved;
    if (step === 'inspect') return committed ? { ...snap,evaluation:applied,stateVersion:1,cursor:1,
      state:{...snap.state,lastEvaluatedAt:100} } : snap;
    if (step === 'apply') { committed = true; return applied; }
  },context([{result:{sourceId:'prometheus',outcome:'TIMEOUT'}},{result:{sourceId:'prometheus',outcome:'INVALID'}}]));
  const {attempt} = await f.store.reserve(reservation);
  const late = await f.store.collect(attempt!,'prometheus');
  await f.store.finalise(attempt!,0,fp);
  await expect(f.store.record(late)).rejects.toThrow('Stale attempt');
  await expect(f.store.collect(attempt!,'prometheus')).rejects.toThrow();
  expect(f.steps).not.toContain('observe');
  await expect(f.store.finalise(attempt!,0,fp)).resolves.toEqual(applied);
  expect(f.steps.filter(s => s === 'apply')).toHaveLength(1);
});

it('returns the original commit on a matching replay only', async () => {
  const f = writer(step => step === 'reserve' ? reserved :
    step === 'inspect' ? { ...snap,evaluation:applied,stateVersion:1,cursor:1,state:{...snap.state,lastEvaluatedAt:100} } : null);
  const { attempt } = await f.store.reserve(reservation);
  await expect(f.store.finalise(attempt!,0,fp)).resolves.toEqual(applied);
  await expect(f.store.finalise(attempt!,1,fp)).rejects.toThrow();
  await expect(f.store.finalise(attempt!,0,'a'.repeat(64))).rejects.toThrow();
  expect(f.steps).not.toContain('apply');
});

it.each([null,{ ...applied,stateVersion:2 },{ ...applied,inventoryVersion:'a'.repeat(64) }])(
  'retires the client on an Outbox failure or inconsistent reply (%#)', async bad => {
    const f = writer(step => {
      if (step === 'reserve') return reserved;
      if (step === 'inspect') return snap;
      if (step === 'apply') {
        if (!bad) throw new Error('Outbox failed');
        return bad;
      }
    });
    const { attempt } = await f.store.reserve(reservation);
    await expect(f.store.finalise(attempt!,0,fp)).rejects.toThrow();
    expect(f.release.mock.calls.slice(-2)).toEqual([[true],[false]]);
    expect(f.steps.filter(x => x === 'COMMIT')).toHaveLength(1);
  });

it.each([{ cursor:-1 },{ results:[] },{ evaluation:{ ...ready,attemptId:randomUUID() } },
  { state:{ ...snap.state,active:[{}] } },{ now:0 },{ results:[...results,...results] },
  { evaluation:{ ...ready,status:'APPLIED' } },{ evaluation:{ ...ready,inventoryVersion:'b'.repeat(64) } }])(
  'rejects corrupt snapshot data (%#)', async patch => {
    const f = writer(() => ({ ...snap,...patch }));
    await expect(f.store.inspect(evaluationId)).rejects.toThrow();
    expect(f.steps).toContain('ROLLBACK');
  });

it('never rebinds terminal evidence after inspection or recovery', async () => {
  const f = writer((step,args) => {
    if (step === 'reserve') return reserved;
    if (step === 'recover') return { ...reserved,leaseGeneration:2 };
    if (step === 'inspect') return snap;
  },context([{result:{sourceId:'prometheus',outcome:'TIMEOUT'}},{result:{sourceId:'prometheus',outcome:'TIMEOUT'}}]));
  const { attempt } = await f.store.reserve(reservation);
  const old = await f.store.collect(attempt!,'prometheus');
  const info = await f.store.nextPending();
  expect(info?.evaluation).not.toHaveProperty('attemptId');
  await expect(f.store.collect({ ...attempt! },'prometheus')).rejects.toThrow();
  const next = await f.store.recover({ evaluationId,previousGeneration:1,ownerId:randomUUID(),attemptId:randomUUID(),leaseMs:10 });
  expect(Object.isFrozen(attempt)).toBe(true);
  expect(Object.isFrozen(old)).toBe(true);
  await expect(f.store.record({ ...old,attempt:next.attempt! } as typeof old)).rejects.toThrow();
  await expect(f.store.record(old)).rejects.toThrow('Stale attempt');
  await expect(f.store.collect(attempt!,'prometheus')).rejects.toThrow();
  expect(f.steps).not.toContain('observe');
});

it('retains the original recovery identity and never issues a superseded attempt', async () => {
  const input = { ...reservation,previousGeneration:1 };
  const f = writer((step,args) => {
    if (step === 'recover') {
      expect(args.slice(4)).toEqual([reservation.attemptId,evaluationId,reservation.ownerId,100,1]);
      return { ...reserved,leaseGeneration:2,superseded:true };
    }
  });
  const result = f.store.recover(input);
  input.previousGeneration = 5;
  expect(await result).toEqual({ generation:2,leaseUntil:200,superseded:true,attempt:null });
});

it.each(['23503','23505','40001','40P01','ROLLBACK'])('distinguishes definitive commit failure %s', async code => {
  const f = writer(step => {
    if (step === 'reserve') return reserved;
    if (step === 'COMMIT') {
      if (code === 'ROLLBACK') return code;
      throw Object.assign(new Error(),{ code,severity:'ERROR' });
    }
  });
  await expect(f.store.reserve(reservation)).rejects.toThrow(IncidentRejected);
  expect(f.release).toHaveBeenCalledWith(true);
  expect(f.steps.slice(-5)).toEqual(['COMMIT',begin,'identity','reconcile','SETTLE_COMMIT']);
  expect(f.steps).not.toContain('ROLLBACK');
});

it.each(['confirmed','absent','conflict','superseded'])('reconciles lost acknowledgements independently (%s)', async outcome => {
  const f = writer(step => {
    if (step === 'reserve') return reserved;
    if (step === 'COMMIT') throw new Error('lost');
  });
  await expect(f.store.reserve(reservation)).rejects.toThrow(IncidentCommitUnknown);
  expect(f.steps.at(-1)).toBe('COMMIT');
  expect(f.release).toHaveBeenCalledWith(true);
  await expect(f.store.reconcile(reservation.attemptId)).rejects.toThrow();
  const other = fixture(() => null,admin,f.ctx);
  if (!('abandon' in other.store)) throw new Error();
  await expect(other.store.abandon(abandon)).rejects.toThrow('Reconciliation');
  expect(other.pool.connect).not.toHaveBeenCalled();
  const independent = writer((step,args) => {
    if (step === 'reconcile') {
      expect(JSON.parse(args.at(-1) as string)[2]).toEqual(['reserve',evaluationId,reservation.ownerId,100,50]);
      return outcome;
    }
  },f.ctx);
  expect(await independent.store.reconcile(reservation.attemptId)).toBe(outcome);
  expect(independent.steps).not.toContain('reserve');
});

it('treats a client error during commit as indeterminate even when the driver resolves', async () => {
  const f = writer(step => {
    if (step === 'reserve') return reserved;
    if (step === 'COMMIT') f.events.emit('error');
  });
  await expect(f.store.reserve(reservation)).rejects.toThrow(IncidentCommitUnknown);
  expect(f.release).toHaveBeenCalledWith(true);
});

it.each(['identity','reserve','COMMIT'])('prevents reuse when authority changes during %s', async phase => {
  const f = writer(step => {
    if (step === phase) f.current.mockReturnValue({ ...authority,generation:5 });
    if (step === 'reserve') return reserved;
  });
  if (phase === 'COMMIT') await expect(f.store.reserve(reservation)).rejects.toMatchObject({
    committed:true,operationId:reservation.attemptId });
  else if (phase === 'reserve') {
    await expect(f.store.reserve(reservation)).rejects.toMatchObject({ committed:false,
      cause:{ errors:[expect.any(AuthorityInvalidated),expect.any(AuthorityInvalidated)] } });
  } else await expect(f.store.reserve(reservation)).rejects.toThrow(AuthorityInvalidated);
  await expect(f.store.reserve(reservation)).rejects.toThrow(AuthorityInvalidated);
  expect(f.pool.connect).toHaveBeenCalledTimes(phase === 'identity' ? 1 : 2);
  expect(f.steps.filter(x=>x==='reserve').length).toBeLessThanOrEqual(1);
});

it('blocks admissions while a revocation is pending and only confirms a durable change', async () => {
  const f = writer(() => null);
  let online = false;
  const other = fixture(step => {
    if (step === begin && !online) throw new Error('offline');
    if (step === 'set_epoch') return 5;
  },authAdmin,f.ctx);
  if (!('changeEpoch' in other.store)) throw new Error();
  const change = { ...authority,expected:4,operationId:randomUUID(),approved:false,target:'incident-write' } as const;
  await expect(other.store.changeEpoch(change)).rejects.toThrow('offline');
  expect(f.ctx.status(other.handle,change.target).phase).toBe('revocation-pending-database');
  await expect(f.store.reserve(reservation)).rejects.toThrow(AuthorityInvalidated);
  online = true;
  await other.store.changeEpoch(change);
  expect(f.ctx.status(other.handle,change.target).status).toBe('revoked');
  expect(() => writer(() => null,f.ctx)).toThrow();
  expect(() => fixture(() => null,{...authority,generation:6},f.ctx)).not.toThrow();
});

it.each([{ port:5432 },{ actor:'it_notifier_api' },{ actor:'it_notifier_worker' },{ database:'it_notifier' },
  { namespace:'public' },{ validUntil:100 },{ approvalId:'' },{ generation:0 }])('rejects invalid bindings (%#)', patch => {
  expect(() => fixture(() => null,{ ...authority,...patch })).toThrow();
});
it.each(['actor','principal','cluster','db','host','port'])('checks effective connection %s', async key => {
  const f = writer(() => ({ [key]:'wrong' }));
  await expect(f.store.reserve(reservation)).rejects.toThrow(AuthorityInvalidated);
  expect(f.steps).not.toContain('reserve');
});

it('checks the trusted actor and content of administrative receipts', async () => {
  let actor: string = admin.actor;
  const f = fixture(() => ({ ...abandon,actor,abandonedAt:42,authorizationGeneration:4 }),admin);
  if (!('abandon' in f.store)) throw new Error();
  expect(await f.store.abandon(abandon)).toEqual(await f.store.receipt(abandon.operationId));
  await expect(f.store.abandon({ ...abandon,reasonCode:'OTHER' })).rejects.toThrow();
  actor = 'other';
  await expect(f.store.abandon(abandon)).rejects.toThrow();
});

it('destroys late checkouts on shutdown', async () => {
  const f = writer(() => null);
  const late = Promise.withResolvers<Awaited<ReturnType<typeof f.pool.connect>>>();
  f.pool.connect.mockImplementationOnce(() => late.promise);
  const pending = expect(f.store.reserve(reservation)).rejects.toThrow();
  await f.store.shutdown();
  late.resolve(Object.assign(f.events,{ query:f.query,release:f.release }));
  await pending;
  expect(f.release).toHaveBeenCalledWith(true);
  expect(f.steps).toEqual([]);
});

it.each(['reserve','COMMIT'])('interrupts an outstanding %s without retry', async phase => {
  const reached = Promise.withResolvers<void>();
  const f = writer(step => {
    if (step === phase) {
      reached.resolve();
      return new Promise(() => {});
    }
    if (step === 'reserve') return reserved;
  });
  const pending = expect(f.store.reserve(reservation)).rejects.toThrow(phase === 'COMMIT' ? IncidentCommitUnknown : Error);
  await reached.promise;
  await f.store.shutdown();
  await pending;
  expect(f.release).toHaveBeenCalledWith(true);
  expect(f.pool.connect).toHaveBeenCalledTimes(2);
  expect(f.steps.filter(x=>x==='reserve')).toHaveLength(1);
});

it('cancels a collection before any terminal result has become durable', async () => {
  const f = writer(step => step === 'reserve' ? reserved : null,context([
    {result:{sourceId:'prometheus',outcome:'TIMEOUT'},ready:new Promise<void>(()=>{})}]));
  const { attempt } = await f.store.reserve(reservation);
  const collecting = expect(f.store.collect(attempt!,'prometheus')).rejects.toThrow('interrupted');
  await f.store.shutdown();
  await collecting;
  await expect(f.store.collect(attempt!,'prometheus')).rejects.toThrow('closed');
  expect(f.steps).not.toContain('observe');
});

it('cancels during finalisation before the commit point', async () => {
  const reached = Promise.withResolvers<void>();
  const f = writer(step => {
    if (step === 'reserve') return reserved;
    if (step === 'inspect') return snap;
    if (step === 'apply') {
      reached.resolve();
      return new Promise(() => {});
    }
  });
  const { attempt } = await f.store.reserve(reservation);
  const finalising = expect(f.store.finalise(attempt!,0,fp)).rejects.toMatchObject({committed:false});
  await reached.promise;
  await f.store.shutdown();
  await finalising;
  expect(f.steps.at(-1)).toBe('apply');
  expect(f.release).toHaveBeenLastCalledWith(true);
});

it('enforces the checkout bound even when the pool does not resolve', async () => {
  vi.useFakeTimers();
  try {
    const f = writer(() => null);
    f.pool.connect.mockImplementationOnce(() => new Promise(() => {}));
    const reserving = expect(f.store.reserve(reservation)).rejects.toThrow('interrupted');
    await vi.advanceTimersByTimeAsync(limits.connectMs);
    await reserving;
    expect(f.steps).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it('keeps revocation pending when the database acknowledgement is lost', async () => {
  const f = fixture(step => {
    if (step === 'set_epoch') return 5;
    if (step === 'COMMIT') throw new Error('lost');
  },authAdmin);
  if (!('changeEpoch' in f.store)) throw new Error();
  const change = { ...authority,expected:4,operationId:randomUUID(),approved:false,target:'incident-write' } as const;
  await expect(f.store.changeEpoch(change)).rejects.toThrow(IncidentCommitUnknown);
  expect(f.ctx.status(f.handle,change.target)).toMatchObject({status:'blocked',phase:'indeterminate'});
  expect(() => fixture(() => null,{...authority,generation:6},f.ctx)).toThrow();
  const fresh = fixture(() => ({outcome:'confirmed',epoch:{
    ...change,generation:5,approved:false }}),authAdmin,f.ctx);
  expect(await fresh.store.reconcile(change.operationId)).toBe('confirmed');
  expect(f.ctx.status(f.handle,change.target).status).toBe('revoked');
});

it('retains the operation identity across a lost recovery acknowledgement', async () => {
  const r = { evaluationId,ownerId:randomUUID(),attemptId:randomUUID(),leaseMs:100,previousGeneration:1 };
  const f = writer(step => {
    if (step === 'recover') return { ...reserved,leaseGeneration:2 };
    if (step === 'COMMIT') throw new Error('lost');
  });
  await expect(f.store.recover(r)).rejects.toMatchObject({operationId:r.attemptId});
  await expect(f.store.recover(r)).rejects.toThrow('Reconciliation required');
  const fresh = writer((step,args) => {
    if (step === 'reconcile') {
      expect(args[5]).toBe(r.attemptId);
      expect(JSON.parse(args.at(-1) as string)[2]).toEqual(['recover',evaluationId,r.ownerId,100,1]);
      return 'confirmed';
    }
    if (step === 'recover') return { ...reserved,leaseGeneration:2 };
  },f.ctx);
  expect(await fresh.store.reconcile(r.attemptId)).toBe('confirmed');
  expect((await fresh.store.recover(r)).attempt?.attemptId).toBe(r.attemptId);
});

it('pins the provisional all-missing UTF-8 vector independently of JSONB key order', () => {
  expect(fp).toBe('0041d2ffb029d9f09c2ecd65d8553ea0d63be0fff9ab43ec9d20476641c45115');
  expect(digest(canonicalContent([...results].reverse()))).toBe(fp);
  expect(digest(JSON.stringify(results,null,2))).not.toBe(fp);
});

it('admits only inventory administration for materialisation', async () => {
  const f = fixture((step,args) => {
    if (step !== 'materialise') return;
    expect(digest(args[5] as string)).toBe(args[6]);
    return inventoryVersion;
  },{ ...authority,actor:'n02_test_inventory',capability:'incident-inventory-admin' });
  if (!('materialise' in f.store)) throw new Error();
  expect(Object.keys(f.store).sort()).toEqual(['materialise','reconcile','shutdown','unresolved']);
  expect(await f.store.materialise()).toBe(inventoryVersion);
  expect(f.steps).toEqual([begin,'identity','intend','INTENT_COMMIT',begin,'identity','materialise','COMMIT',
    begin,'identity','reconcile','SETTLE_COMMIT']);
});

it('rejects repurposing a bound pool for a different capability', () => {
  const f = writer(() => null);
  expect(() => f.ctx.bind(f.pool,admin,() => admin)).toThrow(AuthorityInvalidated);
});

it('never resubmits a write on a revoked context after commit loss', async () => {
  const f = writer(step => {
    if (step === 'reserve') return reserved;
    if (step === 'COMMIT') {
      f.current.mockReturnValue({ ...authority,generation:5 });
      throw new Error('acknowledgement lost');
    }
  });
  await expect(f.store.reserve(reservation)).rejects.toThrow(IncidentCommitUnknown);
  await expect(f.store.reserve(reservation)).rejects.toThrow(AuthorityInvalidated);
  expect(f.pool.connect).toHaveBeenCalledTimes(2);
  expect(f.steps.filter(x=>x==='reserve')).toHaveLength(1);
  const fresh = fixture(() => 'superseded',{ ...authority,generation:6 },f.ctx);
  expect(await fresh.store.reconcile(reservation.attemptId)).toBe('superseded');
  expect(fresh.steps).not.toContain('reserve');
});

const epochChange = (expected = 4,approved = false) => ({ ...authority,expected,approved,
  operationId:randomUUID(),target:'incident-write' as const });
function administrator(ctx = context(),answer: Handler = () => null,access: IncidentAuthority = authAdmin) {
  const f = fixture(answer,access,ctx);
  if (!('changeEpoch' in f.store)) throw new Error();
  return { ...f,store:f.store };
}

it.each(['shutdown','invalidated','expired','obsolete','stale target'])(
  'refuses %s administration before publishing any block',async failure => {
    const f = writer(() => null);
    const a = administrator(f.ctx,() => null,{...authAdmin,validUntil:Date.now()+60000});
    if (failure === 'shutdown') await a.store.shutdown();
    if (failure === 'invalidated') a.current.mockReturnValue({...authAdmin,revision:'b'.repeat(40)});
    const observer = administrator(f.ctx,() => null,{...authAdmin,generation:failure==='obsolete'?5:4});
    const before = f.ctx.status(observer.handle,'incident-write');
    const clock = vi.spyOn(Date,'now');
    try {
      if (failure === 'expired') clock.mockReturnValue(Date.now()+61000);
      await expect(a.store.changeEpoch(epochChange(failure==='stale target'?3:4))).rejects.toThrow();
      expect(f.ctx.status(observer.handle,'incident-write')).toEqual(before);
      expect(a.pool.connect).not.toHaveBeenCalled();
      await expect(f.store.inspect(evaluationId)).resolves.toBeNull();
    } finally { clock.mockRestore(); }
  });

it('excludes foreign handles and all non-administrative capabilities from epoch control', () => {
  const f = writer(() => null);
  for (const access of [authority,admin,{...authority,capability:'incident-inventory-admin' as const}]) {
    const other = fixture(()=>null,access,f.ctx);
    expect(other.store).not.toHaveProperty('changeEpoch');
    expect(()=>f.ctx.status(other.handle,'incident-write')).toThrow(AuthorityInvalidated);
  }
  const foreign = administrator();
  expect(()=>f.ctx.status(foreign.handle,'incident-write')).toThrow(AuthorityInvalidated);
  expect(()=>incidentPersistence({...foreign.handle})).toThrow(AuthorityInvalidated);
});

it('serialises revocations across handles and rejects both target and operation collisions',async () => {
  const f = writer(()=>null);
  const gate = Promise.withResolvers<number>();
  const a = administrator(f.ctx,step=>step==='set_epoch'?gate.promise:null);
  const b = administrator(f.ctx);
  const change = epochChange();
  const revoke = a.store.changeEpoch(change);
  expect(f.ctx.status(b.handle,change.target)).toMatchObject({phase:'requested',status:'blocked'});
  const duplicate = b.store.changeEpoch({...change});
  await expect(b.store.changeEpoch(epochChange())).rejects.toThrow('Conflicting');
  await expect(b.store.changeEpoch({...change,target:'incident-abandon'})).rejects.toThrow('Conflicting');
  await expect(f.store.inspect(evaluationId)).rejects.toThrow(AuthorityInvalidated);
  gate.resolve(5);
  expect(await Promise.all([revoke,duplicate])).toEqual([5,5]);
  expect(a.steps.filter(x=>x==='set_epoch')).toHaveLength(1);
  expect(b.steps).toEqual([]);
});

it('reports the active generation and retains every superseded approval after two rotations',async () => {
  const a = administrator(context(),(step,args)=>step==='set_epoch'?Number(args[6])+1:null);
  const bind = (generation:number)=>fixture(()=>null,{...authority,generation},a.ctx).store;
  const revoke = epochChange(1);
  for (const generation of [1,3]) {
    const old = bind(generation);
    await a.store.changeEpoch(generation===1?revoke:epochChange(generation));
    expect(a.ctx.status(a.handle,revoke.target)).toMatchObject({phase:'confirmed',status:'revoked',activeGeneration:null});
    await a.store.changeEpoch(epochChange(generation+1,true));
    expect(()=>bind(generation)).toThrow(AuthorityInvalidated);
    await expect(old.unresolved()).rejects.toThrow(AuthorityInvalidated);
    const fresh = bind(generation+2);
    if (!('inspect' in fresh)) throw new Error();
    await expect(fresh.inspect(evaluationId)).resolves.toBeNull();
    expect(a.ctx.status(a.handle,revoke.target)).toMatchObject({status:'active',activeGeneration:generation+2});
  }
  expect(await a.store.changeEpoch(revoke)).toBe(2);
  expect(a.ctx.status(a.handle,revoke.target)).toMatchObject({generation:5,activeGeneration:5,revokedGenerations:[1,3]});
});

it.each([['N0201','generation-conflict'],['23514','rejected']] as const)(
  'does not confirm a rejected epoch change (%s) or silently restore a handle',async (code,phase)=>{
    const f = writer(()=>null);
    const change = epochChange();
    const idle = writer(()=>null,f.ctx);
    const a = administrator(f.ctx,step=>{
      if (step==='set_epoch') throw Object.assign(new Error('denied'),{code,severity:'ERROR'});
    });
    await expect(a.store.changeEpoch(change)).rejects.toThrow('denied');
    expect(f.ctx.status(a.handle,change.target)).toMatchObject({phase,status:'blocked',revokedGenerations:[]});
    await expect(f.store.inspect(evaluationId)).rejects.toThrow(AuthorityInvalidated);
    await expect(a.store.reconcile(change.operationId)).rejects.toThrow('Independent');
    const other = administrator(f.ctx,()=>({outcome:'rejected',epoch:{...change,generation:4,approved:true}}));
    expect(await other.store.reconcile(change.operationId)).toBe('rejected');
    expect(f.ctx.status(other.handle,change.target)).toMatchObject({phase:'rejected',status:'active',activeGeneration:4});
    await expect(f.store.inspect(evaluationId)).rejects.toThrow(AuthorityInvalidated);
    await expect(idle.store.inspect(evaluationId)).rejects.toThrow(AuthorityInvalidated);
    expect(()=>writer(()=>null,f.ctx)).not.toThrow();
  });

const synthetic = {sourceId:'prometheus',outcome:'TIMEOUT'} as const;
const takeover = { evaluationId,previousGeneration:1,ownerId:randomUUID(),attemptId:randomUUID(),leaseMs:100 };
const acquireAnswer:Handler = step=>step==='reserve'?reserved:{...reserved,leaseGeneration:2};

it('cannot submit old bytes to a fresh request but allows a new identical observation and exact replay',async ()=>{
  const f = writer(acquireAnswer,context([{result:synthetic},{result:{...synthetic}}]));
  const old = (await f.store.reserve(reservation)).attempt!;
  const response = await f.store.collect(old,'prometheus');
  const next = (await f.store.recover(takeover)).attempt!;
  expect(f.store).not.toHaveProperty('beginResponse');
  for (const payload of [synthetic,{...synthetic},response]) {
    await expect(Reflect.apply(f.store.collect,f.store,[next,'prometheus',payload])).rejects.toThrow();
  }
  await expect(f.store.record(response)).rejects.toThrow('Stale');
  const current = await f.store.collect(next,'prometheus');
  expect(current.requestId).not.toBe(response.requestId);
  expect(current.responseId).not.toBe(response.responseId);
  expect(Object.isFrozen(current)).toBe(true);
  expect(Object.isFrozen(next)).toBe(true);
  for (const copy of [{...current},{...current,requestId:response.requestId},{...current,responseId:response.responseId}]) {
    await expect(f.store.record(copy)).rejects.toThrow();
  }
  for (const field of Object.keys(next)) {
    await expect(f.store.collect({...next,[field]:randomUUID()},'prometheus')).rejects.toThrow();
  }
  await f.store.record(current);
  await f.store.record(current);
  const observations = f.query.mock.calls.filter(([q])=>q.includes('incident_observe(')).map(([,args])=>args);
  const text = JSON.stringify(synthetic);
  expect(observations).toHaveLength(2);
  expect(observations[0]).toEqual(observations[1]);
  expect(observations[0]?.slice(4)).toEqual([current.responseId,evaluationId,next.attemptId,
    next.ownerId,2,current.requestId,text,digest(text)]);
  await expect(f.store.collect(next,'prometheus')).rejects.toThrow('No authorised');
});

it('discards a response still in flight when its lease is replaced',async ()=>{
  const release = Promise.withResolvers<void>();
  const f = writer(acquireAnswer,context([{result:synthetic,ready:release.promise}]));
  const old = (await f.store.reserve(reservation)).attempt!;
  const result = expect(f.store.collect(old,'prometheus')).rejects.toThrow();
  await f.store.recover(takeover);
  release.resolve();
  await result;
  expect(f.steps).not.toContain('observe');
});

it.each(['INTENT_COMMIT','SETTLE_COMMIT'])('distinguishes acknowledgement loss at %s',async phase=>{
  const f = writer(step=>{
    if (step===phase) throw new Error('disconnect');
    if (step==='reserve') return reserved;
  });
  const operationId = reservation.attemptId;
  await expect(f.store.reserve(reservation)).rejects.toMatchObject(phase==='INTENT_COMMIT'?
    {operationId,message:expect.stringMatching(/Unconfirmed/)}:{operationId,committed:true});
  await expect(f.store.reserve(reservation)).rejects.toThrow('Reconciliation');
  expect(f.steps.filter(x=>x==='reserve')).toHaveLength(phase==='INTENT_COMMIT'?0:1);
  expect(f.release).toHaveBeenLastCalledWith(true);
});

// This mock models durable replies only. The isolated suite must prove locking.
it.each(['confirmed','absent','superseded','conflict','unknown'])(
  'requires settlement in a different composition after lost confirmation (%s)',async outcome=>{
    let unsettled = false;
    const coordination: Handler = (step,args)=>{
      const [cap,id,requestContext,mode,witness] = args.slice(4);
      if (step==='intend') {
        if (cap===admin.capability && unsettled) throw new Error('Reconciliation required');
        if (cap===authority.capability) unsettled=true;
        return 'registered';
      }
      if (step==='unresolved') {
        expect(id).toBe(evaluationId);
        return unsettled?[reservation.attemptId]:[];
      }
      if (mode==='reconcile') {
        expect(requestContext).not.toBe(original.handle.context);
        expect(id).toBe(reservation.attemptId);
        expect(witness).toBeNull();
        unsettled = ['conflict','unknown'].includes(outcome);
        return {outcome};
      }
      return {outcome:'confirmed'};
    };
    const original = fixture(step=>{
      if (step==='reserve') return reserved;
      if (step==='COMMIT') throw new Error('disconnect');
    },authority,context(),coordination);
    const other = fixture(()=>({...abandon,actor:admin.actor,abandonedAt:42,authorizationGeneration:4}),admin,context(),coordination);
    if (!('reserve' in original.store) || !('abandon' in other.store)) throw new Error();
    await expect(original.store.reserve(reservation)).rejects.toThrow(IncidentCommitUnknown);
    await expect(other.store.abandon(abandon)).rejects.toThrow('Reconciliation');
    expect(other.steps).not.toContain('abandon');
    const restarted = fixture(()=>null,authority,context(),coordination);
    expect(await restarted.store.unresolved(evaluationId)).toEqual([reservation.attemptId]);
    expect(await restarted.store.reconcile(reservation.attemptId)).toBe(outcome);
    if (['conflict','unknown'].includes(outcome)) {
      await expect(other.store.abandon(abandon)).rejects.toThrow('Reconciliation');
    } else {
      expect(await restarted.store.unresolved(evaluationId)).toEqual([]);
      await expect(other.store.abandon(abandon)).resolves.toMatchObject(abandon);
    }
    expect(restarted.steps).not.toContain('reserve');
  });

it('retains a definitive generation conflict when technical settlement is unavailable',async ()=>{
  const ctx = context();
  const f = fixture(step=>{
    if (step==='set_epoch') throw Object.assign(new Error('stale'),{code:'N0201',severity:'ERROR'});
  },authAdmin,ctx,step=>{
    if (step==='intend') return 'registered';
    throw new Error('offline');
  });
  if (!('changeEpoch' in f.store)) throw new Error();
  const change = epochChange();
  await expect(f.store.changeEpoch(change)).rejects.toMatchObject({committed:false,operationId:change.operationId});
  expect(ctx.status(f.handle,change.target)).toMatchObject({phase:'generation-conflict',status:'blocked'});
  const next = administrator(ctx,()=>({outcome:'absent',epoch:{...change,generation:6,approved:true}}));
  await next.store.reconcile(change.operationId);
  expect(ctx.status(next.handle,change.target)).toMatchObject({phase:'rejected',activeGeneration:6});
  expect(()=>writer(()=>null,ctx)).toThrow(AuthorityInvalidated);
});

it('rejects an incompatible administrative snapshot without unblocking the writer',async ()=>{
  const a = administrator(context(),step=>{
    if (step==='set_epoch') return 5;
    if (step==='COMMIT') throw new Error('lost');
  });
  const change = epochChange();
  await expect(a.store.changeEpoch(change)).rejects.toThrow(IncidentCommitUnknown);
  const other = administrator(a.ctx,()=>({outcome:'confirmed',epoch:{...change,target:'incident-abandon',generation:5}}));
  await expect(other.store.reconcile(change.operationId)).rejects.toThrow('Invalid incident data');
  const stale = administrator(a.ctx,()=>({outcome:'confirmed',epoch:{...change,generation:4,approved:true}}));
  await expect(stale.store.reconcile(change.operationId)).rejects.toThrow('Inconsistent epoch receipt');
  expect(a.ctx.status(a.handle,change.target)).toMatchObject({phase:'indeterminate',status:'blocked'});
  const current = administrator(a.ctx,()=>({outcome:'confirmed',epoch:{...change,generation:6,approved:true}}));
  expect(await current.store.reconcile(change.operationId)).toBe('confirmed');
  expect(a.ctx.status(a.handle,change.target)).toMatchObject({activeGeneration:6,revokedGenerations:[4]});
});
