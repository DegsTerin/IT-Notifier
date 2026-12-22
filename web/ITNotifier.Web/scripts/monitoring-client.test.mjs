import test from 'node:test';
import assert from 'node:assert/strict';
import { ageSnapshot, monitoringClient, parseSnapshot } from '../src/services/monitoring-client.ts';

const start = Date.UTC(2026, 11, 20);
const when = new Date(start).toISOString();
import { catalogue } from '../../../backend/packages/contracts/dist/monitoring.js';
import { present } from '../../../backend/packages/application/dist/monitoring.js';
const sample = present(Object.fromEntries(catalogue.map(d => {
  const direct = d.coverage === 'DIRECT';
  return [d.key, { availability: 'AVAILABLE', lastSuccessAt: when, checkedAt: when, observedAt: direct ? when : null,
    status: direct ? 'UP' : 'UNKNOWN', lastKnownStatus: direct ? 'UP' : null,
    errorCode: direct ? null : 'SIGNAL_UNVERIFIED' }];
})), start);
const drain = () => new Promise(resolve => setImmediate(resolve));
const token = 'a'.repeat(43);

test('rejects malformed, foreign and ambiguous snapshots and drops extra fields', () => {
  for (const bad of [null, {}, { ...sample, schemaVersion: 1 }, { ...sample, sources: [] },
    { ...sample, environments: [...sample.environments, ...sample.environments] },
    { ...sample, environments: [{ ...sample.environments[0], id: 'ubuntu-hyperv' }] }]) {
    assert.throws(() => parseSnapshot(bad));
  }
  const value = parseSnapshot({ ...sample, extra: 'private' });
  assert.doesNotMatch(JSON.stringify(value), /private/);
  assert.equal(ageSnapshot(value, 45000).environments[0].services[0].status, 'UNKNOWN');
  assert.equal(ageSnapshot(value, 44000).environments[0].services[0].status, 'UP');
});

async function loggedIn(t) {
  t.mock.timers.enable({ apis: ['Date','setTimeout','setInterval'], now: start });
  let view;
  let visible = true;
  const hits = [];
  const responses = [Response.json({ userCode: 'TEST-0123', transaction: 'b'.repeat(43), interval: 5,
    expiresAt: start + 900000, verificationUri: 'https://github.com/login/device' }),
    Response.json({ interval: 10 }, { status: 202 }),
    Response.json({ session: token, expiresAt: start + 1800000 }), Response.json(sample)];
  const client = monitoringClient(v => { view = v; }, () => visible, async (url, init) => {
    hits.push({ url, init });
    return responses.shift() ?? Response.json(sample);
  });
  client.start();
  await drain();
  assert.equal(view.code, 'TEST-0123');
  t.mock.timers.tick(5000);
  await drain();
  t.mock.timers.tick(9999);
  assert.equal(hits.length, 2);
  t.mock.timers.tick(1);
  await drain();
  assert.equal(view.phase, 'active');
  assert.equal(hits[3].init.headers.Authorization, 'Bearer ' + token);
  assert.equal(hits[3].init.credentials, 'omit');
  assert.equal(hits[3].init.cache, 'no-store');
  assert.ok(view.snapshot);
  assert.doesNotMatch(JSON.stringify(view), new RegExp(token));
  return { client, hits, responses, view: () => view, visible(v) { visible = v; client.refresh(); } };
}

test('polls only when visible, refreshes on return and erases private data on logout', async t => {
  const ctx = await loggedIn(t);
  t.mock.timers.tick(15000);
  await drain();
  assert.equal(ctx.hits.length, 5);
  ctx.visible(false);
  t.mock.timers.tick(60000);
  await drain();
  assert.equal(ctx.hits.length, 5);
  assert.equal(ctx.view().snapshot.environments[0].services[0].freshness, 'STALE');
  ctx.visible(true);
  await drain();
  assert.equal(ctx.hits.length, 6);
  ctx.client.logout();
  assert.equal(ctx.view().snapshot, undefined);
  assert.match(ctx.hits.at(-1).url, /logout$/);
});

test('expires even when hidden and clears stale requests', async t => {
  const ctx = await loggedIn(t);
  ctx.visible(false);
  t.mock.timers.tick(1800000);
  await drain();
  assert.equal(ctx.view().phase, 'signed-out');
  assert.equal(ctx.view().snapshot, undefined);
});

test('ignores superseded requests and clears a revoked session', async t => {
  const ctx = await loggedIn(t);
  const delayed = Promise.withResolvers();
  ctx.responses.push(delayed.promise, new Response(null, { status: 401 }));
  ctx.client.refresh();
  const old = ctx.hits.at(-1);
  ctx.client.refresh();
  assert.equal(old.init.signal.aborted, true);
  await drain();
  delayed.resolve(Response.json(sample));
  await drain();
  assert.equal(ctx.view().phase, 'signed-out');
  assert.equal(ctx.view().snapshot, undefined);
});

test('a failed refresh ages the last accepted result and a valid response recovers', async t => {
  const ctx = await loggedIn(t);
  ctx.responses.push(new Response(null, { status: 503 }));
  ctx.client.refresh();
  await drain();
  assert.match(ctx.view().message, /unavailable/);
  assert.equal(ctx.view().snapshot.environments[0].services[0].status, 'UP');
  ctx.visible(false);
  t.mock.timers.tick(45000);
  await drain();
  assert.equal(ctx.view().snapshot.environments[0].services[0].status, 'UNKNOWN');
  ctx.visible(true);
  await drain();
  assert.equal(ctx.view().snapshot.environments[0].services[0].status, 'UP');
  assert.equal(ctx.view().message, '');
  ctx.client.dispose();
});

test('five-second request deadline clears pending sign-in and leaves no bearer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let state;
  const client = monitoringClient(view => { state = view; }, () => true,
    async (_, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
    }));
  client.start();
  t.mock.timers.tick(5000);
  await drain();
  assert.equal(state.phase, 'signed-out');
  assert.match(state.message, /unavailable/);
  client.dispose();
});

test('independently ages API and exporter evidence and counts only current statuses', () => {
  const body = structuredClone(sample);
  const wsl = body.environments[0];
  const api = wsl.services.find(s => s.id === 'grafana-api');
  const node = wsl.services.find(s => s.id === 'node-exporter');
  api.observedAt = new Date(start - 44000).toISOString();
  node.observedAt = new Date(start - 73000).toISOString();
  const view = parseSnapshot(body);
  const first = ageSnapshot(view, 1000);
  assert.equal(first.environments[0].healthyTargetCount, 4);
  assert.equal(first.environments[0].services.find(s => s.id === 'grafana-api').freshness, 'STALE');
  const next = ageSnapshot(view, 2000);
  assert.equal(next.environments[0].healthyTargetCount, 3);
  assert.equal(next.environments[0].services[0].lastKnownStatus, 'UP');
  assert.equal(next.environments[1].services[0].status, 'UP');
  assert.equal(view.environments[0].healthyTargetCount, 5);
  assert.equal(ageSnapshot(view, 45000).environments.flatMap(e => e.services).filter(s => s.status !== 'UNKNOWN').length, 0);
});

test('matches the closed inventory by ID irrespective of order and never accepts an indirect UP', () => {
  const body = structuredClone(sample);
  body.environments.reverse();
  body.sources.reverse();
  for (const env of body.environments) env.services.reverse();
  assert.deepEqual(parseSnapshot(body), parseSnapshot(sample));
  const docker = body.environments.find(env => env.id === 'docker-desktop');
  const mongo = docker.services.find(s => s.id === 'mongodb');
  Object.assign(mongo, { status: 'UP', isAvailable: true, observedAt: when, lastKnownStatus: 'UP',
    errorCode: null, freshness: 'CURRENT' });
  docker.healthyTargetCount++;
  assert.throws(() => parseSnapshot(body));
});
