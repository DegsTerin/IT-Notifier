import { fresh, signalLifetime, workerLifetime } from '@it-notifier/domain';
import { snapshotCatalogue as catalogue, hosts, sources, type Cycle, type Environment, type Snapshot, type Stored } from '@it-notifier/contracts';

export interface MonitoringStore {
  inventory(): Promise<boolean>;
  persist(observations: Cycle): Promise<void>;
}

export async function pollOnce<S extends { readonly aborted: boolean }>(
  store: MonitoringStore, collect: (signal: S) => Promise<Cycle>, signal: S,
) {
  if (signal.aborted || !await store.inventory() || signal.aborted) return;
  const cycle = await collect(signal);
  if (!signal.aborted) await store.persist(cycle);
}

// Reads see either a complete committed cycle or the uninitialised inventory.
export function present(rows: Stored, now = Date.now()): Snapshot {
  const checkedAt = rows[catalogue[0]!.key]!.checkedAt;
  const active = fresh(checkedAt, now, workerLifetime);
  const summary: Snapshot['sources'] = sources.map(id => {
    const row = rows[catalogue.find(item => item.source === id)!.key]!;
    return { id, availability: active ? row.availability : 'UNKNOWN', lastSuccessAt: row.lastSuccessAt,
      errorCode: !active ? 'WORKER_STALE' : row.availability === 'UNAVAILABLE' ? row.errorCode : null };
  });
  const environments = (Object.keys(hosts) as Environment[]).map(id => {
    const services: Snapshot['environments'][number]['services'] = catalogue.filter(d => d.environment === id).map(d => {
      const row = rows[d.key]!;
      if (row.checkedAt !== checkedAt) throw new Error('Inconsistent cycle.');
      const recent = fresh(row.observedAt, now, d.type === 'api' ? workerLifetime : signalLifetime);
      const status = active && recent && row.availability === 'AVAILABLE' && d.coverage === 'DIRECT'
        ? row.status : 'UNKNOWN';
      const stale = row.errorCode === 'SIGNAL_STALE' || (!!row.observedAt && (!active || !recent));
      return {
        id: d.id, name: d.name, targetType: d.type, sourceId: d.source, coverage: d.coverage,
        status, isAvailable: status !== 'UNKNOWN', lastKnownStatus: row.lastKnownStatus,
        observedAt: row.observedAt, checkedAt, errorCode: !active ? 'WORKER_STALE' :
          row.errorCode ?? (stale ? 'SIGNAL_STALE' : null),
        freshness: stale ? 'STALE' : status === 'UNKNOWN' ? 'MISSING' : 'CURRENT',
      };
    });
    return { id, monitorHost: hosts[id], status: 'UNKNOWN' as const, targetCount: services.length,
      healthyTargetCount: services.filter(s => s.status === 'UP').length,
      directCount: services.filter(s => s.coverage === 'DIRECT').length, services };
  });
  return { schemaVersion: 2, generatedAt: new Date(now).toISOString(), checkedAt, sources: summary, environments };
}
