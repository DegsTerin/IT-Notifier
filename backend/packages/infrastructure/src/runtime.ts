import { verifyInstalled } from './artifact.js';
import type { Database } from './database.js';
import { Socket } from 'node:net';
import type { RuntimeEnvironment } from './runtime-config.js';
import type { RuntimeLimits } from './runtime-limits.js';
import type { Report } from './runtime-events.js';
import type { Purpose } from './authorization-state.js';
import { Acquisition, ClientGuard, managePool, preparePool } from './postgres.js';

export type { Database } from './database.js';
export { runProcess, type Compose, type RuntimeService } from './lifecycle.js';
export { runtimeReporter, type Report } from './runtime-events.js';
export { loadRuntimeLimits, type RuntimeLimits } from './runtime-limits.js';

// pg attaches its socket error and close listeners *after* connect returns.
// Let it finish wiring the handshake even when the transport throws inline.
class StartupSocket extends Socket {
  openingStarted = false;
  failedToOpen = false;

  // pg configures the transport before connect. A failure here also leaves
  // the socket without pg's listeners and must not trigger a Terminate write.
  override setNoDelay(noDelay?: boolean): this {
    this.openingStarted = true;
    return super.setNoDelay(noDelay);
  }

  override connect(...args: unknown[]): this {
    this.openingStarted = true;
    try {
      Reflect.apply(super.connect, this, args);
    } catch {
      this.failedToOpen = true;
    }
    return this;
  }
}

// The entry point binds the purpose. The original four-argument factory has
// no persistent authority, even when called from JavaScript with extra args.
export function createDatabaseFor(purpose: Purpose): typeof createDatabase {
  if (purpose !== 'api' && purpose !== 'worker') throw new Error('Invalid database purpose.');
  return (url, env, limits, report) => openDatabase(url, env, limits, report, purpose);
}

export function createDatabase(
  databaseUrl: string,
  env: RuntimeEnvironment,
  limits: RuntimeLimits,
  report: Report,
): Promise<Database> {
  return openDatabase(databaseUrl, env, limits, report);
}

async function openDatabase(
  databaseUrl: string,
  env: RuntimeEnvironment,
  limits: RuntimeLimits,
  report: Report,
  purpose?: Purpose,
): Promise<Database> {
  const prepared = preparePool(databaseUrl, env, limits, purpose);
  const { assertAccess, capability } = prepared;
  if (env.RUNTIME_PROFILE === 'persistent-local') {
    const { ssl, enableChannelBinding } = prepared.options;
    if (!ssl || !ssl.rejectUnauthorized || !('checkServerIdentity' in ssl) || !enableChannelBinding) {
      throw new Error('Secure PostgreSQL transport required.');
    }
  }
  if (capability) {
    if (!purpose || !env.DB_RUNTIME_REVISION) throw new Error('Missing release identity.');
    verifyInstalled(purpose, env.DB_RUNTIME_REVISION, capability.manifestSha256);
  }
  const { connectionTimeoutMillis: clientConnectionTimeoutMillis, ...options } = prepared.options;
  if (!Number.isInteger(clientConnectionTimeoutMillis) || clientConnectionTimeoutMillis < 1 ||
      clientConnectionTimeoutMillis > 2147483647) {
    throw new Error('Invalid DB_CONNECT_TIMEOUT_MS.');
  }
  const { Pool, Client } = await import('pg');
  assertAccess();
  type PhysicalClient = InstanceType<typeof Client>;
  const guard = new ClientGuard();
  const transports = new Map<PhysicalClient, PromiseWithResolvers<void>>();
  const waiting = new Set<() => void>();
  let reserved: RuntimeClient | undefined;

  // A pool removal can follow a failed end(). Only a confirmed disconnect
  // returns a physical slot, even if the pool has already requested a replacement.
  function confirmTransportClosed(client: PhysicalClient) {
    const closed = transports.get(client);
    if (!closed) return;
    transports.delete(client);
    closed.resolve();
    waiting.values().next().value?.();
  }

  class RuntimeClient extends Client {
    private refused = false;
    private closing?: Promise<void>;
    private readonly ticket!: Acquisition;
    private readonly socket!: StartupSocket;

    constructor(ticket?: Acquisition) {
      // The pool can request an idle client's replacement on a later tick.
      // Only the guarded admission below constructs a physical pg.Client.
      if (!(ticket instanceof Acquisition)) {
        const candidate = reserved!;
        reserved = undefined;
        try {
          assertAccess();
        } catch {
          candidate.refused = true;
        }
        return candidate;
      }
      assertAccess();
      let supplied = false;
      const socket = new StartupSocket();
      super({
        ...options,
        connectionTimeoutMillis: clientConnectionTimeoutMillis,
        stream: () => {
          if (supplied) throw new Error('Unexpected database transport reuse.');
          supplied = true;
          return socket;
        },
      });
      if (!supplied) throw new Error('Database transport unavailable.');
      this.socket = socket;
      guard.watch(this);
      socket.on('error', () => guard.retire(this));
      socket.once('close', () => {
        // close can precede the throw. Check the outcome after connect unwinds,
        // even if pg missed close and will never emit its own end event.
        queueMicrotask(() => {
          if (socket.failedToOpen) confirmTransportClosed(this);
        });
      });
      this.ticket = ticket;
    }

    // An idle error during pool shutdown can re-enter end() before the
    // first close callback runs. Share one physical close across both callers.
    override end(): Promise<void>;
    override end(callback: (error: Error) => void): void;
    override end(callback?: (error: Error) => void) {
      if (!this.closing) {
        // The end attempt may fail while the transport is still alive.
        // Keep its disconnect promise separate from the pool's callback.
        const attempt = Promise.withResolvers<void>();
        this.closing = attempt.promise;
        let settled = false;
        const finish = (failed: boolean) => {
          if (settled) return;
          settled = true;
          if (failed) {
            guard.retire(this);
            attempt.reject(new Error('Database disconnect failed.'));
            report('database.pool_error');
            return;
          }
          if (!this.socket.failedToOpen) confirmTransportClosed(this);
          attempt.resolve();
        };
        try {
          super.end(error => finish(Boolean(error)));
        } catch {
          finish(true);
        }
      }
      if (!callback) return this.closing;
      // pg calls the completion callback without an argument on success.
      void this.closing.then(callback as () => void, callback);
    }

    override connect(): Promise<PhysicalClient>;
    override connect(callback: Parameters<PhysicalClient['connect']>[0]): void;
    override connect(callback?: Parameters<PhysicalClient['connect']>[0]) {
      if (!callback) {
        return new Promise<PhysicalClient>((resolve, reject) => {
          this.connect((error: Error | null) => error ? reject(error) : resolve(this));
        });
      }
      // @types/pg models the success and error callbacks as a union.
      let settled = false;
      const done = (error: Error | null) => {
        if (settled) return;
        settled = true;
        if (error) (callback as (err: Error) => void)(error);
        else (callback as (err: null, client: PhysicalClient) => void)(null, this);
      };
      const reject = () => queueMicrotask(() => done(new Error('Database acquisition interrupted.')));
      const start = () => {
        waiting.delete(start);
        delete this.ticket.onCancel;
        try {
          assertAccess();
        } catch {
          this.refused = true;
        }
        if (this.refused || guard.failed(this) || this.ticket.expired || performance.now() >= this.ticket.deadline) {
          if (transports.size < options.max) waiting.values().next().value?.();
          return reject();
        }
        if (transports.size >= options.max) {
          waiting.add(start);
          this.ticket.onCancel = start;
          return;
        }
        // A failed handshake can reject before the transport actually ends.
        transports.set(this, Promise.withResolvers<void>());
        this.once('end', () => confirmTransportClosed(this));
        try {
          super.connect(done);
        } catch {
          guard.retire(this);
          if (!this.socket.openingStarted) {
            reject();
            void this.end().catch(() => {});
            return;
          }
          this.socket.failedToOpen = true;
        }
        if (this.socket.failedToOpen || guard.failed(this)) {
          // Also cover an inline error event before pg could observe it.
          this.socket.failedToOpen = true;
          guard.retire(this);
          queueMicrotask(() => {
            const error = new Error('Database acquisition interrupted.');
            try {
              if (!this.socket.destroyed) this.socket.destroy(error);
            } catch {
              report('database.pool_error');
            }
            // A failed or delayed destroy must not strand the pool callback.
            // The physical slot still belongs to the transport until close/end.
            done(error);
          });
        }
      };
      start();
    }
  }

  // Only the adapter times acquisition. A native waiter timeout can release
  // a late replacement as healthy without ever delivering it to our adapter.
  const pool = new Pool({ ...options, connectionTimeoutMillis: 0, Client: RuntimeClient });
  async function acquire(ticket: Acquisition) {
    const candidate = new RuntimeClient(ticket);
    reserved = candidate;
    try {
      return await pool.connect();
    } finally {
      // A healthy idle checkout did not need its disconnected replacement.
      if (reserved === candidate) reserved = undefined;
    }
  }
  return managePool(pool, env, limits, report, transports, acquire, guard, assertAccess, capability);
}
