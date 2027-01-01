// The edge and browser both rebuild the same closed, public projection.
// No private selector, upstream text, URL or unrecognised field crosses this boundary.
const environments = [
  ['ubuntu-wsl2', 'Ubuntu 24.04 - WSL2', [
    ['node-exporter','Linux Exporter'], ['postgresql-exporter','PostgreSQL Exporter'],
    ['postgresql','PostgreSQL','database'], ['prometheus-api','Prometheus API','api','prometheus-health'],
    ['grafana-api','Grafana API','api','grafana-health'],
  ]],
  ['ubuntu-hyperv', 'Ubuntu Server - Hyper-V', [
    ['node-exporter','Linux Exporter'], ['mysql-exporter','MySQL Exporter'], ['mysql','MySQL','database'],
  ]],
  ['windows-notebook', 'Windows 11 - Notebook', [
    ['windows-exporter','Windows Exporter'], ['mssql-server','Microsoft SQL Server','database'],
  ]],
  ['docker-desktop', 'Docker Desktop', [
    ['docker-engine','Docker Engine Metrics'], ['mongodb-exporter','MongoDB Exporter'], ['mongodb','MongoDB','database'],
  ]],
];
const sourceCodes = ['SOURCE_TIMEOUT','SOURCE_UNAVAILABLE','SOURCE_INVALID'];
const codes = [...sourceCodes, null, 'WORKER_STALE','TARGET_MISSING','TARGET_AMBIGUOUS','SCRAPE_FAILED',
  'SIGNAL_STALE','SIGNAL_INVALID','DEPENDENCY_FAILED','SIGNAL_UNVERIFIED','COLLECTOR_FAILED',
  'METRIC_MISSING','QUERY_FAILED','HEALTH_FAILED','CONNECTION_FAILED'];
const conclusive = ['UP','DOWN','DEGRADED'];
function check(ok) {
  if (!ok) throw new Error('Invalid snapshot');
}
function date(value) {
  check(value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value));
  return value;
}
function exact(items, count, id) {
  check(Array.isArray(items) && items.length === count);
  const matches = items.filter(item => item.id === id);
  check(matches.length === 1);
  return matches[0];
}

// The optional loopback observation follows the V2 poll. Discard invalid
// evidence independently so a failed probe cannot hide the other services.
export function projectLoki(row, checkedAt, generatedAt) {
  if (!checkedAt || typeof row?.observedAt !== 'string' || row.checkedAt !== checkedAt ||
      !['UP', 'DOWN', 'UNKNOWN'].includes(row.status)) return;
  const cycle = Date.parse(checkedAt);
  const observed = Date.parse(row.observedAt);
  const now = Date.now();
  if (!Number.isFinite(observed) || new Date(observed).toISOString() !== row.observedAt ||
      observed < cycle || observed > now || now - cycle >= 45000 ||
      Date.parse(generatedAt) - cycle >= 45000) return;
  return { checkedAt, observedAt: row.observedAt, status: row.status };
}

export function projectSnapshot(body) {
  check(body.schemaVersion === 2);
  const generatedAt = date(body.generatedAt);
  const checkedAt = date(body.checkedAt);
  check(generatedAt && (!checkedAt || Date.parse(checkedAt) <= Date.parse(generatedAt)));
  const active = checkedAt && Date.parse(generatedAt) - Date.parse(checkedAt) < 45000;
  const sources = ['prometheus','prometheus-health','grafana-health'].map(id => {
    const { availability, lastSuccessAt, errorCode } = exact(body.sources, 3, id);
    date(lastSuccessAt);
    check(!lastSuccessAt || (checkedAt && Date.parse(lastSuccessAt) <= Date.parse(checkedAt)));
    check(!active ? availability === 'UNKNOWN' && errorCode === 'WORKER_STALE'
      : availability === 'AVAILABLE' ? lastSuccessAt === checkedAt && errorCode === null
      : availability === 'UNAVAILABLE' && sourceCodes.includes(errorCode));
    return { id, availability, lastSuccessAt, errorCode };
  });
  const projected = environments.map(([id, monitorHost, definitions]) => {
    const env = exact(body.environments, environments.length, id);
    check(env.monitorHost === monitorHost && env.status === 'UNKNOWN');
    const services = definitions.map(([id, name, targetType = 'system_service', sourceId = 'prometheus']) => {
      const row = exact(env.services, definitions.length, id);
      const { status, lastKnownStatus, observedAt, freshness, errorCode } = row;
      // During rollout the previous V2 API still sends three unmeasured database rows.
      const upgraded = ['mysql', 'mongodb', 'mssql-server'].includes(id);
      const coverage = upgraded && row.coverage === 'INDIRECT' ? 'INDIRECT' : 'DIRECT';
      const source = sources.find(item => item.id === sourceId);
      const isAvailable = status !== 'UNKNOWN';
      check(row.name === name && row.targetType === targetType && row.sourceId === sourceId &&
        row.coverage === coverage && row.checkedAt === checkedAt && row.isAvailable === isAvailable &&
        codes.includes(errorCode) && (lastKnownStatus === null || conclusive.includes(lastKnownStatus)));
      date(observedAt);
      check((observedAt === null) === (lastKnownStatus === null) &&
        (!observedAt || (checkedAt && Date.parse(observedAt) <= Date.parse(checkedAt))));
      const lifetime = targetType === 'api' ? 45000 : 75000;
      const recent = observedAt && Date.parse(generatedAt) - Date.parse(observedAt) < lifetime;
      if (isAvailable) {
        check(coverage === 'DIRECT' && active && recent && source.availability === 'AVAILABLE' &&
          conclusive.includes(status) && status === lastKnownStatus && freshness === 'CURRENT');
        if (upgraded) {
          const exporter = exact(env.services, definitions.length, id === 'mssql-server' ? 'windows-exporter' : id + '-exporter');
          check(exporter.status === 'UP' && (id === 'mssql-server'
            ? Date.parse(observedAt) <= Date.parse(exporter.observedAt) : observedAt === exporter.observedAt));
        }
        const downCode = targetType === 'api' ? 'HEALTH_FAILED' :
          targetType === 'database' ? 'CONNECTION_FAILED' : 'SCRAPE_FAILED';
        check(status === 'DOWN' ? errorCode === downCode : errorCode === null);
      } else {
        const stale = errorCode === 'SIGNAL_STALE' || (observedAt && (!active || !recent));
        check(freshness === (stale ? 'STALE' : 'MISSING'));
        if (source.availability !== 'AVAILABLE') check(errorCode === source.errorCode);
      }
      return { id, name, targetType, sourceId, coverage, status, lastKnownStatus, observedAt,
        checkedAt, freshness, errorCode, isAvailable };
    });
    const healthyTargetCount = services.filter(s => s.status === 'UP').length;
    const directCount = services.filter(s => s.coverage === 'DIRECT').length;
    const targetCount = services.length;
    check(env.targetCount === targetCount && env.directCount === directCount && env.healthyTargetCount === healthyTargetCount);
    return { id, monitorHost, status: 'UNKNOWN', targetCount, healthyTargetCount, directCount, services };
  });
  check([10, 13].includes(projected.reduce((total, env) => total + env.directCount, 0)));
  const lokiReadiness = projectLoki(body.lokiReadiness, checkedAt, generatedAt);
  return { schemaVersion: 2, generatedAt, checkedAt, sources, environments: projected,
    ...(lokiReadiness && { lokiReadiness }) };
}

export async function readJson(result, limit) {
  if (result.headers.get('Content-Type')?.split(';')[0] !== 'application/json'
      || Number(result.headers.get('Content-Length')) > limit || !result.body) {
    await result.body?.cancel();
    throw new Error();
  }
  // Content-Length may be absent or inaccurate. Count the actual stream.
  const reader = result.body.getReader();
  const bytes = new Uint8Array(limit);
  let used = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (used + value.length > limit) {
      await reader.cancel();
      throw new Error();
    }
    bytes.set(value, used);
    used += value.length;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used)));
}
