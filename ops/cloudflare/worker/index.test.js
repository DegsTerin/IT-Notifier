import test from 'node:test';
import assert from 'node:assert/strict';
import edge from './index.js';

const Origin = 'https://degsterin.github.io';
const customOrigin = 'https://it-notifier.degsterin.com';
const customApi = 'https://it-notifier-api.degsterin.com';
const legacyApi = 'https://it-notifier-api.degsterin.workers.dev';
const snap = '/api/v1/monitoring/snapshot';
const start = '/api/v1/auth/device/start';
const token = 'a'.repeat(43);
const Authorization = 'Bearer ' + token;
const request = (path, method = 'GET', headers = {}) =>
  new Request(legacyApi + path, { method, headers: { Origin, ...headers } });
const local = fetch => ({ API: { fetch } });

test('preflight stays at the edge and only accepts supported methods and headers', async () => {
  let calls = 0;
  const env = local(() => calls++);
  for (const [path, method, names, status] of [
    [snap, 'GET', 'authorization, Content-Type', 204], [start, 'POST', 'Content-Type', 204],
    [snap, 'PUT', 'Authorization', 403], [snap, 'GET', 'Cookie', 403], ['/health/ready','GET','',404],
  ]) {
    const res = await edge.fetch(request(path, 'OPTIONS', {
      'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': names,
    }), env);
    assert.equal(res.status, status);
    assert.equal(res.headers.get('Access-Control-Allow-Credentials'), null);
    if (status === 204) {
      assert.equal(res.headers.get('Access-Control-Allow-Origin'), Origin);
      assert.equal(res.headers.get('Access-Control-Allow-Methods'), method);
    }
  }
  assert.equal(calls, 0);
});

test('denies readiness, unsupported requests and cross-origin probes without forwarding', async () => {
  let calls = 0;
  for (const [req, status] of [
    [request('/health/ready'),404], [request('/metrics'),404], [request('/health/live?x=1'),404],
    [request(snap, 'POST'),404],  [request(start, 'POST', { Origin: 'https://example.org' }),403],
    [request('/health/live','GET',{ Origin: '' }),403], [request(snap + '/'),404],
  ]) {
    const result = await edge.fetch(req, local(() => calls++));
    assert.equal(result.status, status);
    if (status === 403) assert.equal(result.headers.get('Access-Control-Allow-Origin'), null);
  }
  assert.equal(calls, 0);
});

test('only forwards specific headers and strips conflicting CORS and private auth fields', async () => {
  let call;
  const res = await edge.fetch(request(start, 'POST', { Authorization, Cookie: 'private' }), local((url, init) => {
    call = { url, init };
    return Response.json({ transaction: token, userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device',
      expiresAt: 900000, interval: 5, device_code: 'private', access_token: 'private' },
    { headers: { 'Access-Control-Allow-Origin': '*', 'Set-Cookie': 'private' } });
  }));
  assert.equal(res.status, 200);
  assert.equal(call.url, 'http://localhost' + start);
  assert.deepEqual(call.init.headers, { Origin });
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), Origin);
  assert.equal(res.headers.get('Set-Cookie'), null);
  assert.doesNotMatch(await res.text(), /private/);
});

test('stream limits, redirects, upstream errors and malformed payloads fail closed', async () => {
  for (const response of [new Response('bad'), Response.redirect('https://invalid.example'),
    Response.json({ schemaVersion: 1, padding: 'x'.repeat(16384) }),
    Response.json({ error: 'private' }, { status: 500 }), new Response('x'.repeat(16385), {
      headers: { 'content-type': 'application/json', 'content-length': '1' },
    })]) {
    const res = await edge.fetch(request(snap), local(() => response));
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.doesNotMatch(await res.text(), /private/);
  }
  const live = await edge.fetch(request('/health/live'), local(() => Response.json({ status: 'live', other: true })));
  assert.deepEqual(await live.json(), { status: 'live' });
});

test('four environments cross the in-memory Worker, API, edge and PWA boundaries', async t => {
  const { projectSnapshot } = await import('./snapshot.js');
  const { prometheus } = await import('../../../backend/packages/infrastructure/dist/prometheus.js');
  const { pollOnce } = await import('../../../backend/packages/application/dist/monitoring.js');
  const { buildApi } = await import('../../../backend/apps/api/dist/app.js');
  const { deviceFlow } = await import('../../../backend/apps/api/dist/device-flow.js');
  // Use a single deterministic wall clock for scrape, worker, auth and snapshot.
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 8, 1) });
  const when = new Date(Date.now() - 1000).toISOString();
  const replies = [{ device_code: 'hidden', user_code: 'TEST-0001', expires_in: 900, interval: 5,
    verification_uri: 'https://github.com/login/device' }, { access_token: 'hidden' }, { id: 42 }];
  const auth = deviceFlow({ GITHUB_OAUTH_CLIENT_ID: 'synthetic', GITHUB_ALLOWED_USER_ID: '42' },
    async () => Response.json(replies.shift()), Date.now);
  let stored;
  const store = { inventory: async () => true, persist: async observation => {
    stored = Object.fromEntries(Object.entries(observation).map(([key, row]) => [key, {
      ...row, lastSuccessAt: row.availability === 'AVAILABLE' ? row.checkedAt : null,
      lastKnownStatus: row.status === 'UNKNOWN' ? null : row.status,
    }]));
  } };
  const collect = prometheus(async input => {
    const url = new URL(input);
    if (url.pathname === '/-/ready') return new Response('ready');
    if (url.pathname === '/api/health') return Response.json({ database: 'ok' });
    const activeTargets = [{
      job: 'docker', instance: '127.0.0.1:9323', monitor_host: 'Docker Desktop',
    }, {
      job: 'node', instance: '192.0.2.1:9100', monitor_host: 'Ubuntu Server - Hyper-V',
    }, {
      job: 'windows', instance: '192.0.2.1:9182', monitor_host: 'Windows 11 - Notebook',
    }].map(labels => ({ labels, health: 'up', lastError: '', lastScrape: when }));
    activeTargets.push({
      labels: { job: 'wsl', instance: '127.0.0.1:9100', monitor_host: 'Ubuntu 24.04 - WSL2' },
      health: 'down', lastError: 'private endpoint', lastScrape: when,
    });
    return Response.json({ status: 'success', data: { activeTargets } });
  }, '192.0.2.1');
  await pollOnce(store, collect, new AbortController().signal);
  assert.equal(stored['wsl-linux-exporter'].status, 'DOWN');
  assert.equal(stored['wsl-linux-exporter'].observedAt, when);
  const api = buildApi({ readinessProbe: async () => false,
    privateApi: { auth, snapshot: async () => stored } });
  const env = local(async (url, { method, headers }) => {
    const path = new URL(url).pathname;
    if (path === snap) {
      assert.equal(headers.Authorization, undefined,
        'public snapshot must not forward Authorization');
    }
    const result = await api.inject({ method, url: path, headers });
    assert.equal(result.headers['access-control-allow-origin'], undefined);
    return new Response(result.statusCode === 204 ? null : result.body, { status: result.statusCode, headers: result.headers });
  });
  try {
    const fromCustomDomain = await edge.fetch(new Request(customApi + snap, {headers:{Origin:customOrigin}}),env);
    assert.equal(fromCustomDomain.status, 200);
    assert.equal(fromCustomDomain.headers.get('Access-Control-Allow-Origin'), customOrigin);
    assert.equal((await fromCustomDomain.json()).schemaVersion, 2);
    const publicBeforeLogin = await edge.fetch(request(snap), env);
    assert.equal(publicBeforeLogin.status, 200);
    assert.equal(publicBeforeLogin.headers.get('Access-Control-Allow-Origin'), Origin);
    const publicData = await publicBeforeLogin.json();
    assert.equal(publicData.schemaVersion, 2);
    assert.equal(publicData.environments.length, 4);
    assert.equal(publicData.environments.flatMap(e => e.services).length, 13);
    assert.equal(
      (await edge.fetch(request('/api/v1/auth/device/poll', 'POST'), env)).status,
      401,
    );
    assert.equal(
      (await edge.fetch(request('/api/v1/auth/logout', 'POST'), env)).status,
      401,
    );

    const device = await (await edge.fetch(request(start, 'POST'), env)).json();
    t.mock.timers.tick(5000);
    const login = await edge.fetch(request('/api/v1/auth/device/poll', 'POST',
      { Authorization: 'Bearer ' + device.transaction }), env);
    const { session } = await login.json();
    const headers = { Authorization: 'Bearer ' + session };
    const res = await edge.fetch(request(snap, 'GET', headers), env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), Origin);
    const data = await res.json();
    assert.doesNotMatch(JSON.stringify(data), /private endpoint|127[.]0[.]0[.]1/);
    assert.equal(data.schemaVersion, 2);
    assert.equal(data.environments.length, 4);
    assert.equal(data.environments.flatMap(e => e.services).length, 13);
    assert.equal(data.environments[1].services[0].status, 'UP');
    assert.equal(data.environments[2].services[0].status, 'UP');
    assert.equal(data.environments[3].services[0].status, 'UP');
    for (const tamper of [
      d => { d.environments[1] = d.environments[0]; },
      d => { d.environments[0].services[1] = d.environments[0].services[0]; },
      d => { d.environments[1].services[2].coverage = 'INDIRECT'; d.environments[1].directCount--; },
      d => { d.environments[0].healthyTargetCount++; },
      d => { d.sources[0].availability = 'UNAVAILABLE'; },
      d => { d.environments[0].services[0].observedAt = new Date(0).toISOString(); },
    ]) {
      const bad = structuredClone(data);
      tamper(bad);
      assert.throws(() => projectSnapshot(bad));
      const rejected = await edge.fetch(request(snap), local(() => Response.json(bad)));
      assert.equal(rejected.status, 503);
    }
    assert.equal(projectSnapshot(data).environments[0].services[0].status, 'DOWN');
    t.mock.timers.tick(40000);
    const stale = await (await edge.fetch(request(snap), env)).json();
    assert.equal(projectSnapshot(stale).environments[0].services[0].status, 'UNKNOWN');
    assert.equal(stale.sources[0].errorCode, 'WORKER_STALE');
    assert.equal((await edge.fetch(request('/api/v1/auth/logout', 'POST', headers), env)).status, 204);
    const afterLogout = await edge.fetch(request(snap), env);
    assert.equal(afterLogout.status, 200);
    assert.equal(afterLogout.headers.get('Access-Control-Allow-Origin'), Origin);
    assert.equal(api.server.listening, false);
  } finally { await api.close(); }
});

test('accepts an empty POST stream, rejects payloads and never forwards a body', async () => {
  let calls = 0;
  const env = local(async (_url, init) => {
    calls++;
    assert.equal(init.body, undefined);
    return new Response(null, { status: 503 });
  });
  for (const [body, code] of [[new Uint8Array(), 503], ['x', 400], ['{}', 400]]) {
    const req = new Request(legacyApi + start, {
      method: 'POST', headers: { Origin, 'Content-Length': '0' }, body,
    });
    assert.equal((await edge.fetch(req, env)).status, code);
  }
  assert.equal(calls, 1);
});

test('never forwards notification operations through the public edge', async () => {
  let calls = 0;
  for (const prefix of ['/api/v1/notifications/', '/api/v1/private/notifications/']) {
    for (const action of ['config', 'devices', 'device-summary', 'device', 'register', 'preferences',
      'remove', 'test', 'details', 'categories', 'logout', 'revoke', 'incidents', 'incident']) {
      for (const method of ['GET', 'POST', 'OPTIONS']) {
        const res = await edge.fetch(request(prefix + action, method), local(() => calls++));
        assert.equal(res.status, 404);
      }
    }
  }
  assert.equal(calls, 0);
});

test('only the configured HTTPS hosts reach the binding', async () => {
  let calls = 0;
  for (const host of [customApi + '.example', customApi + ':8443', 'http://it-notifier-api.degsterin.com']) {
    for (const [path, method] of [[snap, 'GET'], [start, 'POST']]) {
      const response = await edge.fetch(new Request(host + path, { method, headers: { Origin } }), local(() => calls++));
      assert.equal(response.status, 404);
    }
  }
  assert.equal(calls, 0);
});

test('custom API keeps both exact PWA origins for reads and forwards no credentials', async () => {
  for (const source of [customOrigin, Origin]) {
    const response = await edge.fetch(new Request(customApi + '/health/live', {
      headers:{ Origin:source, Authorization, Cookie:'private' },
    }),local((url,init) => {
      assert.equal(url,'http://localhost/health/live');
      assert.deepEqual(init.headers,{Origin:source});
      return Response.json({status:'live'});
    }));
    assert.equal(response.status,200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'),source);
    assert.equal(response.headers.get('Vary'),'Origin');
    assert.equal(response.headers.get('Access-Control-Allow-Credentials'),null);
  }
});

test('custom API denies lookalikes, authentication, private device and incident routes before the VPC', async () => {
  let calls = 0;
  const env = local(() => calls++);
  for (const source of [customOrigin+'.example',customOrigin+':8443','http://it-notifier.degsterin.com',
    'https://degsterin.com','null','']) {
    const res = await edge.fetch(new Request(customApi+snap,{headers:{Origin:source}}),env);
    assert.equal(res.status,403);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'),null);
  }
  for (const source of [Origin,customOrigin]) {
    for (const path of [start, '/api/v1/auth/device/poll','/api/v1/auth/logout','/api/v1/notifications/test',
      '/api/v1/notifications/register','/api/v1/incidents','/health/ready']) {
      for (const method of ['GET','POST','OPTIONS']) {
        const res = await edge.fetch(new Request(customApi+path,{method,headers:{Origin:source}}),env);
        assert.equal(res.status,404);
      }
    }
  }
  const preflight = await edge.fetch(new Request(customApi+snap,{method:'OPTIONS',
    headers:{Origin:customOrigin,'Access-Control-Request-Method':'GET'}}),env);
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),customOrigin);
  assert.equal(calls,0);
});

test('projects only current Loki results and preserves the closed V2 inventory', async () => {
  const { readFile } = await import('node:fs/promises');
  const example = new URL('../../../web/ITNotifier.Web/docs/monitoring-snapshot.example.json', import.meta.url);
  const fixture = await readFile(example, 'utf8');
  const checkedAt = new Date(Date.now() - 1000).toISOString();
  const body = JSON.parse(fixture.replaceAll(JSON.parse(fixture).checkedAt, checkedAt));
  const reading = { status: 'UP', checkedAt, observedAt: checkedAt };
  for (const lokiReadiness of [
    reading, null, { ...reading, status: 'ready' }, { ...reading, observedAt: 'bad' },
    { ...reading, checkedAt: null }, { ...reading, observedAt: new Date(Date.now()+60000).toISOString() },
  ]) {
    const response = await edge.fetch(request(snap), local(async () =>
      Response.json({ ...body, loki: reading, lokiReadiness: { ...lokiReadiness, detail: 'private' } })));
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual(result.lokiReadiness, lokiReadiness === reading ? reading : undefined);
    assert.equal(result.loki, undefined);
    assert.equal(result.environments.flatMap(e => e.services).length, 13);
  }
});

test('validates fresh database observations against their own exporter and rejects mixed coverage', async () => {
  const { readFile } = await import('node:fs/promises');
  const { projectSnapshot } = await import('./snapshot.js');
  const example = new URL('../../../web/ITNotifier.Web/docs/monitoring-snapshot.example.json', import.meta.url);
  const body = JSON.parse(await readFile(example, 'utf8'));
  const rows = body.environments.flatMap(env => env.services);
  const byId = id => rows.find(row => row.id === id);
  for (const env of body.environments) {
    const db = env.services.find(row => row.coverage === 'INDIRECT');
    if (!db) continue;
    const exporter = byId(db.id === 'mssql-server' ? 'windows-exporter' : db.id + '-exporter');
    Object.assign(db, { coverage: 'DIRECT', status: 'UP', isAvailable: true, errorCode: null,
      lastKnownStatus: 'UP', observedAt: exporter.observedAt, freshness: 'CURRENT' });
    env.directCount++;
    env.healthyTargetCount++;
  }
  byId('mssql-server').observedAt = new Date(Date.parse(byId('windows-exporter').observedAt) - 1000).toISOString();
  assert.equal(projectSnapshot(body).environments.reduce((sum, e) => sum + e.healthyTargetCount, 0), 13);
  for (const [id, offset] of [['mysql', -1], ['mongodb', -1], ['mssql-server', 1001]]) {
    const original = byId(id).observedAt;
    byId(id).observedAt = new Date(Date.parse(original) + offset).toISOString();
    assert.throws(() => projectSnapshot(body));
    byId(id).observedAt = original;
  }
  const env = body.environments.find(e => e.id === 'ubuntu-hyperv');
  env.directCount--;
  env.healthyTargetCount--;
  Object.assign(byId('mysql'), { coverage: 'INDIRECT', status: 'UNKNOWN', isAvailable: false,
    errorCode: 'SIGNAL_UNVERIFIED', freshness: 'MISSING', observedAt: null, lastKnownStatus: null });
  assert.throws(() => projectSnapshot(body));
});
