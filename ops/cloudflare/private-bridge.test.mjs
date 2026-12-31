import test from 'node:test';
import assert from 'node:assert/strict';
import { relay } from './private-bridge.mjs';

const origin = 'https://degsterin.github.io';
const SNAP = '/api/v1/monitoring/snapshot';
const LIVE = '/health/live';
const START = '/api/v1/auth/device/start';
const POLL = '/api/v1/auth/device/poll';
const LOGOUT = '/api/v1/auth/logout';

let capturedUpstream = [];

function normalizeHeaders(headers) {
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    out[key.toLowerCase()] = value;
  }
  return out;
}

function makeMockResponse(body, status = 200) {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  const bytes = Buffer.from(payload);
  const headers = {
    'content-type': 'application/json',
    'content-length': String(bytes.length),
  };
  return {
    status,
    headers: {
      get: (key) => headers[key.toLowerCase()],
    },
    body: null,
    async arrayBuffer() {
      return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      );
    },
  };
}

let upstreamResponseFactory = () => makeMockResponse(null, 503);

globalThis.fetch = async (url, init) => {
  capturedUpstream.push({
    url,
    init: {
      ...init,
      headers: normalizeHeaders(init.headers ?? {}),
    },
  });
  return upstreamResponseFactory();
};

function makeReq(path, method = 'GET', extraHeaders = {}) {
  return { url: path, method, headers: { origin, ...extraHeaders } };
}

function makeRes() {
  return {
    writeHead(status, headers) {
      this.status = status;
      this.headers = normalizeHeaders(headers || {});
      return this;
    },
    end(body) {
      this.body = body;
    },
  };
}

async function invoke(path, method = 'GET', extraHeaders = {}) {
  const req = makeReq(path, method, extraHeaders);
  const res = makeRes();
  await relay(req, res);
  return res;
}

test('opt-in Loki probe runs once per fresh public cycle and never relays Loki text', async () => {
  const { createLokiCheck } = await import('./loki-readiness.mjs');
  let calls = 0;
  const check = createLokiCheck(async () => {
    calls++;
    return new Response('private details', { status: 503 });
  });
  const checkedAt = new Date(Date.now() - 1000).toISOString();
  upstreamResponseFactory = () => makeMockResponse({ checkedAt });
  for (const path of [LIVE, SNAP, SNAP]) {
    const res = makeRes();
    await relay(makeReq(path), res, check);
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-length'], res.body.length);
    const body = JSON.parse(res.body);
    if (path === LIVE) {
      assert.equal(calls, 0);
      assert.deepEqual(body, { checkedAt });
    } else {
      const { observedAt } = body.lokiReadiness;
      assert.ok(Date.parse(observedAt) >= Date.parse(checkedAt));
      assert.deepEqual(body, { checkedAt, lokiReadiness: { checkedAt, observedAt, status: 'DOWN' } });
    }
  }
  assert.equal(calls, 1);
});

// --- Snapshot público sem Bearer ---
test('GET snapshot is public: no Bearer required or forwarded', async () => {
  upstreamResponseFactory = () => makeMockResponse({ schemaVersion: 2, environments: [] });
  capturedUpstream = [];
  const res = await invoke(SNAP);
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(capturedUpstream.length, 1);
  assert.equal(capturedUpstream[0].init.headers.authorization, undefined);
  assert.equal(capturedUpstream[0].init.headers.cookie, undefined);
});

// --- /health/live público ---
test('GET /health/live is public: no Bearer required', async () => {
  upstreamResponseFactory = () => makeMockResponse({ status: 'live' });
  capturedUpstream = [];
  const res = await invoke(LIVE);
  assert.equal(res.status, 200);
  assert.equal(capturedUpstream.length, 1);
  assert.equal(capturedUpstream[0].init.headers.authorization, undefined);
});

// --- /device/start público ---
test('POST device/start is public: no Bearer required', async () => {
  upstreamResponseFactory = () => makeMockResponse({
    transaction: 'a'.repeat(43), userCode: 'ABCD-1234',
    verificationUri: 'https://github.com/login/device', expiresAt: 900000, interval: 5,
  });
  capturedUpstream = [];
  const res = await invoke(START, 'POST');
  assert.equal(res.status, 200);
  assert.equal(capturedUpstream.length, 1);
  assert.equal(capturedUpstream[0].init.headers.authorization, undefined);
});

// --- /device/poll protegido ---
test('POST device/poll requires Bearer', async () => {
  // Sem auth -> 401
  let res = await invoke(POLL, 'POST');
  assert.equal(res.status, 401);

  // Auth inválido -> 401
  res = await invoke(POLL, 'POST', { authorization: 'Bearer invalid' });
  assert.equal(res.status, 401);

  // Auth válido -> encaminha Authorization
  upstreamResponseFactory = () => makeMockResponse({ interval: 10 }, 202);
  capturedUpstream = [];
  res = await invoke(POLL, 'POST', { authorization: 'Bearer ' + 'a'.repeat(43) });
  assert.equal(res.status, 202);
  assert.equal(capturedUpstream.length, 1, 'fetch should have been called once');
  const authHeader = capturedUpstream[0].init.headers.authorization;
  assert.equal(authHeader, 'Bearer ' + 'a'.repeat(43));
});

// --- /logout protegido ---
test('POST logout requires Bearer', async () => {
  // Sem auth -> 401
  let res = await invoke(LOGOUT, 'POST');
  assert.equal(res.status, 401);

  // Auth válido -> 204 (bridge chama end(204) diretamente, sem consultar upstream)
  upstreamResponseFactory = () => makeMockResponse(null, 204);
  capturedUpstream = [];
  res = await invoke(LOGOUT, 'POST', { authorization: 'Bearer ' + 'a'.repeat(43) });
  assert.equal(res.status, 204);
});

// --- CORS restrito ---
test('rejects cross-origin requests', async () => {
  upstreamResponseFactory = () => makeMockResponse({ schemaVersion: 2, environments: [] });
  const req = makeReq(SNAP, 'GET', { origin: 'https://evil.example.com' });
  const res = makeRes();
  await relay(req, res);
  assert.equal(res.status, 403);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});

// --- Métodos e rotas não permitidos ---
test('rejects unsupported methods on snapshot', async () => {
  const res = await invoke(SNAP, 'POST');
  assert.equal(res.status, 404);
});

test('rejects unknown routes', async () => {
  const res = await invoke('/unknown');
  assert.equal(res.status, 404);
});

test('rejects trailing slash on snapshot', async () => {
  const res = await invoke(SNAP + '/');
  assert.equal(res.status, 404);
});

test('rejects query string on snapshot', async () => {
  const res = await invoke(SNAP + '?x=1');
  assert.equal(res.status, 404);
});

// --- Payload e Content-Length ---
test('rejects POST with content-length on a POST route', async () => {
  const req = { url: START, method: 'POST', headers: { origin, 'content-length': '5' } };
  const res = makeRes();
  await relay(req, res);
  assert.equal(res.status, 400);
});

test('rejects transfer-encoding on any route', async () => {
  const req = { url: SNAP, method: 'GET', headers: { origin, 'transfer-encoding': 'chunked' } };
  const res = makeRes();
  await relay(req, res);
  assert.equal(res.status, 400);
});

// --- Content-Type inválido do upstream ---
test('rejects upstream with invalid Content-Type', async () => {
  upstreamResponseFactory = () => new Response('not json', { status: 200, headers: { 'content-type': 'text/plain' } });
  const res = await invoke(SNAP);
  assert.equal(res.status, 503);
});

// --- API returns a sanitised body for upstream 500 ---
test('upstream 500 preserves the sanitised API error response', async () => {
  upstreamResponseFactory = () => makeMockResponse({ error: 'internal-error' }, 500);
  const res = await invoke(SNAP);
  assert.equal(res.status, 500);
  assert.deepEqual(JSON.parse(String(res.body)), { error: 'internal-error' });
});

// --- Upstream sem Content-Length: 503 ---
test('rejects upstream response without Content-Length', async () => {
  upstreamResponseFactory = () => new Response('not json', { status: 200, headers: { 'content-type': 'application/json' } });
  const res = await invoke(SNAP);
  assert.equal(res.status, 503);
});

// --- Erro de conexão ---
test('returns 503 on connection error', async () => {
  upstreamResponseFactory = () => { throw new TypeError('connection refused'); };
  const res = await invoke(SNAP);
  assert.equal(res.status, 503);
});

// --- Cache-Control no-store em todas as respostas ---
test('all responses include Cache-Control: no-store', async () => {
  upstreamResponseFactory = () => makeMockResponse({ schemaVersion: 2, environments: [] });
  let res = await invoke(SNAP);
  assert.equal(res.headers['cache-control'], 'no-store');

  upstreamResponseFactory = () => new Response(null, { status: 401 });
  res = await invoke(POLL, 'POST', { authorization: 'Bearer ' + 'a'.repeat(43) });
  assert.equal(res.headers['cache-control'], 'no-store');

  upstreamResponseFactory = () => makeMockResponse({ status: 'live' });
  res = await invoke(LIVE);
  assert.equal(res.headers['cache-control'], 'no-store');
});

// --- A validação do schema pertence à API, não ao relay de transporte ---
test('snapshot relay forwards transport-valid JSON without schema validation', async () => {
  upstreamResponseFactory = () => makeMockResponse({ schemaVersion: 1 });
  const res = await invoke(SNAP);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(String(res.body)), { schemaVersion: 1 });
});

// --- Sanitised upstream errors do not expose internal details ---
test('sanitised upstream error responses do not leak internal details', async () => {
  upstreamResponseFactory = () => makeMockResponse({ error: 'internal-error' }, 500);
  const res = await invoke(SNAP);
  assert.equal(res.status, 500);
  const body = String(res.body);
  assert.deepEqual(JSON.parse(body), { error: 'internal-error' });
  assert.doesNotMatch(body, /secret|database|password|token|DATABASE_URL|client_secret/i);
});

// --- Sem encaminhamento de Cookie ou Authorization no snapshot ---
test('snapshot does not forward Cookie or Authorization headers', async () => {
  upstreamResponseFactory = () => makeMockResponse({ schemaVersion: 2, environments: [] });
  capturedUpstream = [];
  await invoke(SNAP, 'GET', { cookie: 'session=secret', authorization: 'Bearer x'.repeat(10) });
  assert.equal(capturedUpstream.length, 1, 'fetch should have been called once');
  assert.equal(capturedUpstream[0].init.headers.cookie, undefined);
  assert.equal(capturedUpstream[0].init.headers.authorization, undefined);
  assert.deepEqual(capturedUpstream[0].init.headers, { origin });
});

test('custom Pages origin reaches only the two public reads with exact origin and no credentials',async()=>{
  const custom = 'https://it-notifier.degsterin.com';
  capturedUpstream = [];
  upstreamResponseFactory = () => makeMockResponse({status:'live'});
  for (const path of [LIVE,SNAP]) {
    const res = await invoke(path,'GET',{origin:custom,authorization:'Bearer '+'a'.repeat(43),cookie:'test'});
    assert.equal(res.status,200);
    assert.deepEqual(capturedUpstream.at(-1).init.headers,{origin:custom});
    assert.equal(res.headers['access-control-allow-origin'],undefined);
  }
  for (const path of [START,POLL,LOGOUT]) {
    assert.equal((await invoke(path,'POST',{origin:custom})).status,403);
  }
  assert.equal((await invoke(LIVE,'GET',{origin:custom+'.invalid'})).status,403);
  assert.equal((await invoke('/api/v1/incidents','GET',{origin:custom})).status,404);
  assert.equal(capturedUpstream.length,2);
});

// --- Rate limit: 240 por 60s (ÚLTIMO teste para não afetar os outros) ---
test('rate limit: 240 requests per 60 seconds, then 429', async () => {
  const realNow = performance.now;
  const importTime = realNow.call(performance);

  try {
    performance.now = () => importTime + 61000;

    upstreamResponseFactory = () => makeMockResponse({ schemaVersion: 2, environments: [] });

    for (let i = 0; i < 240; i++) {
      const res = await invoke(SNAP);
      assert.equal(res.status, 200, `request ${i + 1} should succeed`);
    }

    const res = await invoke(SNAP);
    assert.equal(res.status, 429);
  } finally {
    performance.now = realNow;
  }
});

test('keeps device management off the private bridge to the public edge', async () => {
  for (const action of ['config', 'devices', 'device-summary', 'device', 'register', 'preferences', 'remove', 'test', 'details']) {
    for (const method of ['GET', 'POST']) {
      const res = makeRes();
      await relay(makeReq('/api/v1/notifications/' + action, method, {}), res);
      assert.equal(res.status, 404);
    }
  }
});
