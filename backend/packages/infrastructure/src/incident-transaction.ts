import { AuthorityInvalidated, type Binding, type Client, type CollectionSignal } from './incident-authority.js';

export class IncidentCommitUnknown extends Error {
  constructor(readonly operationId: string) { super('Unconfirmed commit. Reconcile with independent authority.'); }
}
export class IncidentResolutionPending extends Error {
  constructor(readonly operationId: string, readonly committed: boolean, cause: unknown) {
    super('Operation requires independent resolution.',{ cause });
  }
}
export class IncidentRejected extends Error {
  readonly definitive = true;
  constructor(cause: unknown) { super('Transaction definitively rejected.', { cause }); }
}
export const signatures = {
  materialise: ["uuid","text","text"],
  set_epoch: ["uuid","text","bigint","text","boolean","uuid","text"],
  reserve: ["uuid","uuid","uuid","integer","integer"],
  recover: ["uuid","uuid","uuid","integer","bigint"],
  observe: ["uuid","uuid","uuid","uuid","bigint","uuid","text","text"],
  prepare: ["uuid","uuid","uuid","uuid","bigint"],
  apply: ["uuid","uuid","uuid","uuid","bigint","bigint","text","jsonb","jsonb","jsonb"],
  abandon: ["uuid","uuid","text","text","bigint"],
  inspect: ['uuid'],
  receipt: ['uuid'],
  intend: ['text','uuid','uuid','jsonb'],
  unresolved: ['text','uuid'],
  reconcile: ['text','uuid','uuid','text','jsonb'],
} as const;
export type Method = keyof typeof signatures;
export type Call = (method: Method, args: unknown[], readings?: string) => Promise<unknown>;

function bounded<T>(work: Promise<T>, ms: number, signal: AbortSignal) {
  let timer: NodeJS.Timeout;
  let stop: () => void;
  return new Promise<T>((resolve,reject) => {
    stop = () => reject(new Error('Incident operation interrupted.'));
    timer = setTimeout(stop,Math.max(0,ms));
    signal.addEventListener('abort',stop,{ once: true });
    if (signal.aborted || ms <= 0) stop();
    work.then(resolve,reject);
  }).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort',stop);
  });
}

function definite(error: unknown) {
  const e = error as { code?: string; severity?: string } | null;
  return e?.severity === 'ERROR' && /^(23[A-Z0-9]{3}|40001|40P01|25P02|42501|P0001)$/.test(e.code ?? '');
}

export function transactions(b: Binding) {
  const { authority: a, limits } = b;
  const active = new Map<AbortController,Promise<void>>();
  let closed = false;
  const collection = new AbortController();
  function admit() {
    if (closed) throw new Error('Incident store closed.');
    b.check();
  }
  async function run<T>(work: (call: Call) => Promise<T>, operationId?: string): Promise<T> {
    admit();
    const controller = new AbortController();
    const { signal } = controller;
    let done!: () => void;
    active.set(controller,new Promise(resolve => { done=resolve; }));
    let client: Client | undefined;
    let committing = false;
    let begun = false;
    let failed = false;
    let inFlight = false;
    const interrupt = () => { failed = true; controller.abort(); };
    let end = performance.now()+limits.connectMs;
    try {
      const checkout = b.pool.connect();
      try { client = await bounded(checkout,limits.connectMs,signal); }
      catch (error) {
        void checkout.then(late => late.release(true),() => {}).catch(() => {});
        throw error;
      }
      const c = client;
      c.on('error',interrupt);
      end = performance.now()+limits.transactionMs;
      function check() {
        b.check();
        if (signal.aborted || performance.now() >= end) throw new Error('Incident transaction interrupted.');
      }
      async function query(sql: string, args?: unknown[]) {
        check();
        inFlight = true;
        const response = await bounded(c.query(sql,args),Math.min(limits.queryMs,end-performance.now()),signal);
        inFlight = false;
        return response;
      }
      await query('BEGIN ISOLATION LEVEL READ COMMITTED');
      begun = true;
      const identity = await query("SELECT set_config('statement_timeout',$1,true), " +
        "set_config('idle_in_transaction_session_timeout',$2,true), session_user AS actor, current_user AS principal, " +
        "current_database() AS db, inet_server_addr()::text AS host, inet_server_port() AS port, " +
        "current_setting('cluster_name') AS cluster", [String(limits.statementMs),String(limits.transactionMs)]);
      const row = identity.rows[0];
      if (!row || row.actor !== a.actor || row.principal !== a.actor || row.db !== a.database ||
          row.host !== '127.0.0.1/32' && row.host !== '127.0.0.1' || row.port !== a.port ||
          row.cluster !== a.clusterId) throw new AuthorityInvalidated();
      const call: Call = async (method,args,readings) => {
        const types = ['text','bigint','uuid','text',...signatures[method]];
        if (args.length+4 !== types.length) throw new Error('Invalid incident arguments.');
        if (readings !== undefined) {
          if (method !== 'observe') throw new Error('Invalid reading operation.');
          types.push('jsonb');
        }
        const procedure = readings === undefined ? 'incident_'+method : 'resource_observe';
        const params = types.map((t,i) => '$'+(i+1)+'::'+t).join(',');
        const result = await query('SELECT "'+a.namespace+'".'+procedure+'('+params+') AS result',
          [a.scopeId,a.generation,a.approvalId,a.manifestSha256,...args,...(readings === undefined ? [] : [readings])]);
        check();
        if (result.rows.length !== 1 || result.rows[0]?.result === undefined) throw new Error('Missing incident response.');
        return result.rows[0].result;
      };
      const result = await work(call);
      check();
      if (operationId === undefined) {
        await query('ROLLBACK');
        return result;
      }
      committing = true;
      try {
        const ack = await bounded(c.query('COMMIT'),Math.min(limits.queryMs,end-performance.now()),signal);
        if (ack.command === 'ROLLBACK') throw new IncidentRejected(ack);
        if (ack.command !== 'COMMIT' || failed) throw new Error('Missing acknowledgement.');
      } catch (error) {
        if (error instanceof IncidentRejected || definite(error)) {
          if (error instanceof IncidentRejected) throw error;
          if ((error as {code?:string})?.code === '42501') throw new AuthorityInvalidated();
          throw new IncidentRejected(error);
        }
        throw new IncidentCommitUnknown(operationId);
      }
      return result;
    } catch (error) {
      failed = true;
      if (client && begun && !committing && !inFlight && !signal.aborted && end>performance.now()) {
        try { await bounded(client.query('ROLLBACK'),Math.min(limits.queryMs,end-performance.now()),signal); }
        catch { /* Destroy the connection below. */ }
      }
      if (!committing && (error as { code?: string })?.code === '42501') throw new AuthorityInvalidated();
      throw error;
    } finally {
      if (client) {
        client.off('error',interrupt);
        try { client.release(failed); } catch { /* Never mask the transaction outcome. */ }
      }
      active.delete(controller);
      done();
    }
  }
  return { run,admit,signal:collection.signal as CollectionSignal, async shutdown() {
    closed = true;
    b.close();
    collection.abort();
    for (const controller of active.keys()) controller.abort();
    await bounded(Promise.all(active.values()),limits.shutdownMs,new AbortController().signal);
  } };
}
